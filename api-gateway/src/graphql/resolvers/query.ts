import axios from "axios"
import { type Resolver } from "../resolver.js"

const me: Resolver<null, null> = async (_, __, context) => {
    if (context.user.type == "STUDENT") {
        const response = await context.dataSources.studentManagementAPI.getStudent(context.user.id);
        return { ...response, user: response.student };
    } else if (context.user.type == "TEACHER") {
        const response = await context.dataSources.studentManagementAPI.getTeacher(context.user.id);
        return { ...response, user: response.teacher };
    }

    throw Error();
}

const amISetUp: Resolver<null, null> = async (_, __, context) => {
    let isSetUp = Boolean(context.user.isSetUp);

    // The JWT keeps isSetUp from login time. A student who has just finished the
    // setup still has a token saying false, so check the current value.
    if (!isSetUp && context.user.type === "STUDENT") {
        const response = await context.dataSources.studentManagementAPI.getStudent(context.user.id);
        isSetUp = Boolean(response?.student?.isSetUp);
    }

    return {
        status: 200,
        success: true,
        amISetUp: isSetUp
    };
}

const students: Resolver<null, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getStudents();
}

const student: Resolver<null, { id: number }> = async (parent, args, context) => {
    return await context.dataSources.studentManagementAPI.getStudent(args.id);
}

const titles: Resolver<null, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getTitles();
}

const units: Resolver<null, null> = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getUnits();
}

const parts: Resolver<null, null> = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getParts();
}

const projects: Resolver<null, null> = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getProjects();
}

const part: Resolver<null, { id: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getPart(args.id);
};

const project: Resolver<null, { id: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getProject(args.id);
}

const projectTags: Resolver<null, null> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getProjectTags();
}

const notifications: Resolver<null, null> = async (_, args, context) => {
    const response = await axios.get(
        process.env.INTERNAL_NOTIFICATION_SERVER_URL + `/notifications/`,
        {
            headers: {
                "Authorization": context.token
            }
        });

    return response.data;
}

const notification: Resolver<null, { id: number }> = async (_, args, context) => {
    const response = await axios.get(process.env.INTERNAL_NOTIFICATION_SERVER_URL + `/notifications/${args.id}`, {
        headers: {
            "Authorization": context.token
        }
    });

    return response.data;
}

const unreadNotificationCount: Resolver<null, null> = async (_, args, context) => {
    const response = await axios.get(process.env.INTERNAL_NOTIFICATION_SERVER_URL + `/notifications/unread_notification_count`, {
        headers: {
            "Authorization": context.token
        }
    });

    return response.data;
}

const conversations: Resolver<null, null> = async (_, __, context) => {
    try {
        if (!context.user?.email) {
            console.log('No user email in context');
            return [];
        }

        const response: any = await axios.post(
            `${process.env.INTERNAL_MESSAGING_SERVER_URL}/graphql`,
            {
                query: `
                    query {
                        conversations {
                            id
                            participants {
                                id
                                firstName
                                lastName
                                email
                            }
                            lastMessage {
                                content
                                createdAt
                            }
                            createdAt
                        }
                    }
                `
            },
            {
                headers: {
                    Authorization: context.user.email,
                    'Content-Type': 'application/json',
                },
            }
        );

        console.log('API Gateway response:', response.data);
        return response.data?.data?.conversations || [];
    } catch (error) {
        console.error('Error fetching conversations:', error);
        return [];
    }
};

const assignedTeachingProjects: Resolver<null, { teacherId: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getAssignedTeachingProjects(args.teacherId);
}

const assignedStudentGroups: Resolver<null, { teacherId: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getAssignedStudentGroups(args.teacherId);
}

const assignedTags: Resolver<null, { teacherId: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getAssignedTags(args.teacherId);
}

const qualifications: Resolver<null, null> = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getQualifications();
}

const qualification: Resolver<null, { id: string }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getQualification(args.id);
}

const qualificationUnit: Resolver<null, { id: string }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getQualificationUnit(args.id);
}

const ePerusteetQualifications: Resolver<null, null> = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getEPerusteetQualifications();
}

const ePerusteetUnits: Resolver<null, { perusteId: string }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getEPerusteetUnits(args.perusteId);
}

const jobSupervisorSession = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getJobSupervisorSession()
}

const supervisorInternships = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getSupervisorInternships()
}

const supervisorInternship = async (_, args: { id: string }, context) => {
    return await context.dataSources.studentManagementAPI.getSupervisorInternship(args.id)
}

const supervisorInternshipCompetences = async (_, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.getSupervisorInternshipCompetences(args.id);

const allInternships = async (_, __, context) =>
    context.dataSources.studentManagementAPI.getAllInternships();

const internshipCompetences = async (_, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.getInternshipCompetences(args.id);

const worktimeEntries = async (_, args, context) => {
    const { studentId, ...filters } = args;
    return await context.dataSources.studentManagementAPI.getWorktimeEntries(studentId, filters);
}

const projectsToReview = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getProjectsToReview(context.user?.id);
}

const studentCompetences = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getStudentCompetences(args.studentId, args.unitId);
}

const quiz = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getQuiz(args.projectId);
}

const testAccess = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getTestAccess(args.projectId, args.studentId);
}

const externalResults = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getExternalResults(args.projectId);
}

const activityLog = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getActivityLog(args);
}

const groupWorkTeams = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getGroupWorkTeams();
}

const projectTeams = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getProjectTeams(args.projectId);
}

const testUnlocks = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getTestUnlocks(args.projectId);
}

const quizAttempts = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getQuizAttempts(args.projectId, args.studentId);
}

const staff = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getStaff(args);
}

const studentGroups = async (_, __, context) => {
    return await context.dataSources.studentManagementAPI.getStudentGroups();
}

const worktimeReminders = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getWorktimeReminders(args.studentId);
}

const legacyOssiEnabled = async (_, __, context) => {
    const response = await context.dataSources.studentManagementAPI.getLegacyOssiStatus();
    return response?.enabled === true;
}

const legacyThemeDays: Resolver<null, { unitId: string, fresh?: boolean }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getLegacyThemeDays(args.unitId, args.fresh);
}

const legacyProjects: Resolver<null, { partId: string, fresh?: boolean }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getLegacyProjects(args.partId, args.fresh);
}

const teachingQualificationUnits: Resolver<null, { teacherId: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getTeachingQualificationUnits(args.teacherId);
}

const followedParts: Resolver<null, { teacherId: number }> = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.getFollowedParts(args.teacherId);
}

const profile = async (_, args: { userId: string }, context) =>
    context.dataSources.studentManagementAPI.getProfile(args.userId);

const teacherProfiles = async (_, __, context) =>
    context.dataSources.studentManagementAPI.getTeacherProfiles();

const studentAdvising = async (_, args: { studentId: string }, context) =>
    context.dataSources.studentManagementAPI.getStudentAdvising(args.studentId);

const studySchedule = async (_, args: { studentId: string }, context) =>
    context.dataSources.studentManagementAPI.getStudySchedule(args.studentId);

const externalServices = async (_, __, context) => await context.dataSources.studentManagementAPI.getExternalServices();
const allExternalServices = async (_, __, context) => await context.dataSources.studentManagementAPI.getAllExternalServices();
const sampleStudents = async (_, __, context) => await context.dataSources.studentManagementAPI.getSampleStudents();
const myFeedback = async (_, __, context) => await context.dataSources.studentManagementAPI.getMyFeedback();
const feedback = async (_, __, context) => await context.dataSources.studentManagementAPI.getFeedback();
const externalServiceSetup = async (_, __, context) => await context.dataSources.studentManagementAPI.getExternalServiceSetup();

const projectWork = async (_, args: { groupId?: string | null; projectId?: string | null }, context) =>
    context.dataSources.studentManagementAPI.getProjectWork(args.groupId, args.projectId);

const demos = async (_, args: { done?: boolean }, context) =>
    context.dataSources.studentManagementAPI.getDemos(args.done ?? false);

const schoolHolidays = async (_, __, context) =>
    context.dataSources.studentManagementAPI.getSchoolHolidays();

const myAdvisees = async (_, __, context) =>
    context.dataSources.studentManagementAPI.getMyAdvisees();

const instructions = async (_, __, context) =>
    context.dataSources.studentManagementAPI.getInstructions();

const instruction = async (_, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.getInstruction(args.id);

export const Query = {
    profile,
    instructions,
    instruction,
    teacherProfiles,
    studentAdvising,
    studySchedule,
    schoolHolidays,
    demos,
    projectWork,
    externalServices,
    allExternalServices,
    sampleStudents,
    myFeedback,
    feedback,
    externalServiceSetup,
    myAdvisees,
    me,
    amISetUp,
    students,
    student,
    units,
    titles,
    parts,
    projects,
    part,
    project,
    projectTags,
    notifications,
    notification,
    unreadNotificationCount,
    conversations,
    assignedTeachingProjects,
    assignedStudentGroups,
    assignedTags,
    teachingQualificationUnits,
    followedParts,
    jobSupervisorSession,
    supervisorInternships,
    supervisorInternship,
    supervisorInternshipCompetences,
    internshipCompetences,
    allInternships,
    qualifications,
    qualification,
    qualificationUnit,
    ePerusteetQualifications,
    ePerusteetUnits,
    legacyOssiEnabled,
    worktimeEntries,
    worktimeReminders,
    projectsToReview,
    studentGroups,
    staff,
    studentCompetences,
    quiz,
    quizAttempts,
    testAccess,
    testUnlocks,
    projectTeams,
    groupWorkTeams,
    externalResults,
    activityLog,
    legacyThemeDays,
    legacyProjects,
}
