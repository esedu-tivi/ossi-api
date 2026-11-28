import jwt from "jsonwebtoken";
import prisma, { enumUsersScope, type StudentGroup } from "prisma-orm";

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
 * Returns the user for the identity, creating the user and their student or
 * teacher profile on the first login.
 */
export async function findOrCreateUser(identity: LoginIdentity) {
    const { oid, email, firstName, lastName, groupName, scope } = identity;

    return prisma.$transaction(async (transaction) => {

        await transaction.$queryRaw`LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE`

        const isUserInDatabase = await transaction.user.findFirst({ where: { oid } }) != null;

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
                        teachingQualificationId: null
                    }
                })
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
            profile
        };
    });
}

export type LoggedInUser = Awaited<ReturnType<typeof findOrCreateUser>>;

export function signUserToken(userData: LoggedInUser) {
    return jwt.sign(userData, process.env.JWT_SECRET_KEY ?? "", {
        expiresIn: "1d"
    });
}
