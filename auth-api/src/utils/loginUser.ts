import jwt from "jsonwebtoken";
import prisma, { enumUsersScope, type StudentGroup } from "prisma-orm";
import { logActivity } from "prisma-orm/activity";

export interface LoginIdentity {
    /** Stable external id (Entra object id). */
    oid: string;
    email: string;
    firstName: string;
    lastName: string;
    /** Student group (Entra jobTitle). Used only when a student is created. */
    groupName: string;
    scope: enumUsersScope;
}

/**
 * The emails of the first admins of a new installation (INITIAL_ADMIN_EMAILS, separated by
 * commas). Other new staff wait for an admin's approval (issue #75).
 */
export const initialAdminEmails = () => (process.env.INITIAL_ADMIN_EMAILS ?? "")
    .split(",").map(email => email.trim().toLowerCase()).filter(Boolean);

/**
 * Returns the user for the identity, creating the user and their student or
 * teacher profile on the first login.
 */
export async function findOrCreateUser(identity: LoginIdentity) {
    const { oid, email, firstName, lastName, groupName, scope } = identity;

    return prisma.$transaction(async (transaction) => {

        await transaction.$queryRaw`LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE`

        const isUserInDatabase = await transaction.user.findFirst({ where: { oid } }) != null;
        const firstLogin = !isUserInDatabase;

        if (!isUserInDatabase) {
            const createdUser = await transaction.user.create({
                data: {
                    oid,
                    isSetUp: false,
                    firstName,
                    lastName,
                    email,
                    phoneNumber: "",
                    scope,
                    archived: false,
                }
            })

            if (scope === enumUsersScope.STUDENT && createdUser) {
                await transaction.student.create({
                    data: {
                        userId: createdUser.id,
                        qualificationCompletion: null,
                        qualificationTitleId: null,
                        qualificationId: null
                    }
                })

                let studentGroup: StudentGroup | null;

                studentGroup = await transaction.studentGroup.findFirst({
                    where: { groupName }
                })

                if (!studentGroup) {
                    studentGroup = await transaction.studentGroup.create({
                        data: {
                            groupName
                        }
                    })
                }
                await transaction.student.update({
                    where: { userId: createdUser.id },
                    data: {
                        studentGroupId: studentGroup.id
                    }
                })
            } else if (scope === enumUsersScope.TEACHER) {
                await transaction.teacher.create({
                    data: {
                        userId: createdUser.id,
                        teachingQualificationTitleId: null,
                        teachingQualificationId: null,
                        role: initialAdminEmails().includes(email.toLowerCase()) ? "ADMIN" : "PENDING",
                    }
                })
            }

            // The admins are told of the first login (the student management API sends it).
            if (createdUser && (scope === enumUsersScope.STUDENT || scope === enumUsersScope.TEACHER)) {
                await transaction.newUserAnnouncement.create({ data: { userId: createdUser.id } })
            }
        }

        const user = await transaction.user.findFirst({ where: { oid } });

        const profile = scope == enumUsersScope.STUDENT
            ? await transaction.student.findUnique({ where: { userId: user.id } })
            : await transaction.teacher.findUnique({ where: { userId: user.id } });

        return {
            id: user.id,
            oid: user.oid,
            email: user.email,
            isSetUp: user.isSetUp,
            type: scope === enumUsersScope.STUDENT ? "STUDENT" : "TEACHER",
            scope,
            /** A rejected user (issue #75) cannot log in. */
            archived: user.archived === true,
            /** For the user interface; the services read the role from the database. */
            teacherRole: scope === enumUsersScope.TEACHER && profile && "role" in profile ? profile.role : null,
            profile,
            /** The user was created now. For the activity log; not put in the token. */
            firstLogin,
        };
    });
}

export type LoggedInUser = Awaited<ReturnType<typeof findOrCreateUser>>;

export function signUserToken({ firstLogin: _firstLogin, ...userData }: LoggedInUser) {
    return jwt.sign(userData, process.env.JWT_SECRET_KEY ?? "", {
        expiresIn: "1d"
    });
}

/** Logs a login (#93): the first one separately, and a refused one with the reason. */
export async function logLogin(userData: LoggedInUser, method: string) {
    await logActivity({
        action: userData.archived ? "LOGIN_FAILED" : userData.firstLogin ? "FIRST_LOGIN" : "LOGIN",
        userId: userData.id,
        subjectUserId: userData.id,
        details: userData.archived ? { method, reason: "Tunnus ei ole käytössä" } : { method },
    });
}

/** Logs a login that failed before the user was known, e.g. an invalid token or a disallowed account. */
export async function logFailedLogin(method: string, reason: string, email?: string | null) {
    const user = email ? await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } }).catch(() => null) : null;
    await logActivity({
        action: "LOGIN_FAILED",
        userId: user?.id ?? null,
        subjectUserId: user?.id ?? null,
        // An unknown account's email is kept to find out why someone cannot log in.
        details: { method, reason, ...(email && !user ? { email: email.slice(0, 128) } : {}) },
    });
}
