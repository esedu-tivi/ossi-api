import axios from "axios"
import jwt from "jsonwebtoken"
import { config } from "../../config.js"

const login = async (parent, args, context, info) => {
    const response = await axios.post(process.env.INTERNAL_AUTH_API_URL + "/login", { idToken: args.idToken });

    return response.data;
}

// Development only: log in with a made-up email (see auth-api devLogin-router).
const devLogin = async (parent, args, context, info) => {
    if (config.NODE_ENV !== "development") {
        return { status: 404, success: false, message: "Dev login is not available." };
    }

    const response = await axios.post(process.env.INTERNAL_AUTH_API_URL + "/login/dev", args, {
        validateStatus: () => true
    });

    if (response.status === 404) {
        return { status: 404, success: false, message: "Dev login is disabled. Set DEV_LOGIN_ENABLED=true for auth-api." };
    }

    return response.data;
}

const launchExternalService = async (_, args, context) => await context.dataSources.studentManagementAPI.launchExternalService(args.slug);
const addExternalService = async (_, args, context) => await context.dataSources.studentManagementAPI.addExternalService(args.service);
const updateExternalService = async (_, args, context) => await context.dataSources.studentManagementAPI.updateExternalService(args.id, args.service);
const removeExternalService = async (_, args, context) => await context.dataSources.studentManagementAPI.removeExternalService(args.id);

// A mallioppilas's student view: the student management API checks the staff member and the
// student, and the gateway signs a student token for it like the auth API does at login, with
// the staff member who opened it (sampleOpenedBy). It lives one working day.
const openSampleStudent = async (_, args, context) => {
    const result = await context.dataSources.studentManagementAPI.openSampleStudent(args.id);
    if (!result?.success || !result.student) return result;
    const student = result.student;
    const token = jwt.sign({
        id: student.id, oid: student.oid, email: student.email, isSetUp: true,
        type: "STUDENT", scope: "STUDENT", archived: false, teacherRole: null,
        sampleOpenedBy: result.openedBy,
    }, config.JWT_SECRET_KEY, { expiresIn: "8h" });
    return { status: 200, success: true, token, email: student.email, firstName: student.firstName, lastName: student.lastName };
};
const resetSampleStudent = async (_, args, context) => await context.dataSources.studentManagementAPI.resetSampleStudent(args.id);

const sendFeedback = async (_, args, context) => await context.dataSources.studentManagementAPI.sendFeedback(args.feedback);
const createFeedbackIssue = async (_, args, context) => await context.dataSources.studentManagementAPI.createFeedbackIssue(args.id, { title: args.title, body: args.body });
const closeFeedback = async (_, args, context) => await context.dataSources.studentManagementAPI.closeFeedback(args.id, args.issueUrl);
const reopenFeedback = async (_, args, context) => await context.dataSources.studentManagementAPI.reopenFeedback(args.id);

const setStudentQualificationCompletion = async (parent, args, context) =>
    await context.dataSources.studentManagementAPI.setStudentQualificationCompletion(args.studentId, args.qualificationCompletion);

const setStudentQualificationTitle = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.setStudentQualificationTitle(args.studentId, args.qualificationTitleId);
}

const assignQualificationUnitToStudent = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.assignQualificationUnitToStudent(args.studentId, args.qualificationUnitId);
}

const unassignQualificationUnitFromStudent = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.unassignQualificationUnitFromStudent(args.studentId, args.qualificationUnitId);
}

const setUpStudent = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.setUpStudent(args.studentId, args.studentSetupInput);
}

const createProject = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createProject(args.project);
}

const createPart = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createPart(args.part);
}

const updateProject = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateProject(args.id, args.project);
}

const changeProjectStatus = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.changeProjectStatus(args.id, { status: args.status, studentId: args.studentId, teacherComment: args.teacherComment, competenceIds: args.competenceIds ?? undefined })
}

const updateStudentProject = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateStudentProject(args)

}
const updatePart = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updatePart(args.id, args.part);
}

const deleteParts = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.deleteParts(args.ids);
}

const syncQualifications = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.syncQualifications();
}

const setQualificationUnitActive = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.setQualificationUnitActive(args.id, args.isActive);
}

const createLocalQualificationUnit = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createLocalQualificationUnit(args.unit);
}

const updateLocalQualificationUnit = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateLocalQualificationUnit(args.id, args.unit);
}

const deleteLocalQualificationUnit = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.deleteLocalQualificationUnit(args.id);
}

const addUnitsFromOtherQualification = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.addUnitsFromOtherQualification(args.perusteId, args.unitIds, args.qualificationIds);
}

const removeUnitFromOtherQualification = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.removeUnitFromOtherQualification(args.id);
}

const importLegacyThemeDays = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.importLegacyThemeDays(args.unitId, args.themeDayIds);
}

const importLegacyProjects = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.importLegacyProjects(args.partId, args.projectIds);
}

const updatePartOrder = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updatePartOrder(args.unitId, { partOrder: args.partOrder });
}

const updatePartProjectOrder = async (_, args: { partId: string; projectOrder: string[] }, context) =>
    context.dataSources.studentManagementAPI.updatePartProjectOrder(args.partId, args.projectOrder);

const createProjectTag = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createProjectTag({ tagName: args.name });
}

const createProjectTags = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createProjectTags({ tagNames: args.names });
}

const assignProjectToStudent = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.assignProjectToStudent(args)
}
const unassignProjectFromStudent = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.unassignProjectFromStudent(args)
}
const createWorktimeEntry = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.createWorktimeEntry(args)
}
const saveQuiz = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.saveQuiz(args)
}
const createExternalKey = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.createExternalKey(args.projectId)
}
const logView = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.logView(args)
}
const formProjectTeam = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.formProjectTeam(args.projectId, args.studentIds ?? undefined)
}
const joinProjectTeam = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.joinProjectTeam(args.projectId, args.teamId)
}
const leaveProjectTeam = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.leaveProjectTeam(args.projectId, args.teamId)
}
const moveTeamMember = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.moveTeamMember(args.projectId, args.teamId, args.studentId)
}
const removeTeamMember = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.removeTeamMember(args.projectId, args.teamId, args.studentId)
}
const unlockTest = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.unlockTest(args)
}
const removeTestUnlock = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.removeTestUnlock(args.projectId, args.unlockId)
}
const submitQuizAttempt = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.submitQuizAttempt(args)
}
const acknowledgeCompetences = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.acknowledgeCompetences(args)
}
const removeCompetenceAcknowledgement = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.removeCompetenceAcknowledgement(args.studentId, args.competenceId)
}
const acknowledgeQualificationUnit = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.acknowledgeQualificationUnit(args)
}
const removeQualificationUnitAcknowledgement = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.removeQualificationUnitAcknowledgement(args.studentId, args.qualificationUnitId)
}
const convertLegacyLinks = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.convertLegacyLinks(args.dryRun)
}
const setTeacherRole = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.setTeacherRole(args.teacherId, args.role)
}
const archiveTeacher = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.archiveTeacher(args.teacherId)
}
const restoreTeacher = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.restoreTeacher(args.teacherId)
}
const setWorktimeReminderDays = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.setWorktimeReminderDays(args.studentId, args.days ?? null)
}
const updateWorktimeEntry = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.updateWorktimeEntry(args)
}
const deleteWorktimeEntry = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.deleteWorktimeEntry(args)
}

// Job supervisor login (harjoittelujakso): auth-api keeps the links, codes and sessions.
const postToMagicLinkApi = async (path: string, body: object): Promise<any> => {
    try {
        const response = await axios.post(process.env.INTERNAL_AUTH_API_URL + "/auth/magic-link" + path, body);
        return response.data;
    } catch (error: any) {
        const message = error.response?.data?.error || "Unknown error";
        throw new Error(message);
    }
};

const requestMagicLink = async (_: unknown, args: { email: string }, context) =>
    postToMagicLinkApi("/request", { email: args.email, teacherId: context.user?.id });

const verifyMagicLink = async (_: unknown, args: { id: string, token: string }) =>
    postToMagicLinkApi("/verify", { id: args.id, token: args.token });

const requestJobSupervisorCode = async (_: unknown, args: { email: string }) =>
    postToMagicLinkApi("/code/request", { email: args.email });

const verifyJobSupervisorCode = async (_: unknown, args: { email: string, code: string }) =>
    postToMagicLinkApi("/code/verify", { email: args.email, code: args.code });

const createDiaryComment = async (_: unknown, args: { internshipId: string, entryId: string, content: string }, context) =>
    context.dataSources.studentManagementAPI.createDiaryComment(args.internshipId, args.entryId, args.content);

const updateDiaryComment = async (_: unknown, args: { id: string, content: string }, context) =>
    context.dataSources.studentManagementAPI.updateDiaryComment(args.id, args.content);

const deleteDiaryComment = async (_: unknown, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.deleteDiaryComment(args.id);

const createTeacherDiaryComment = async (_: unknown, args: { internshipId: string, entryId: string, content: string }, context) =>
    context.dataSources.studentManagementAPI.createTeacherDiaryComment(args.internshipId, args.entryId, args.content);

const updateTeacherDiaryComment = async (_: unknown, args: { id: string, content: string }, context) =>
    context.dataSources.studentManagementAPI.updateTeacherDiaryComment(args.id, args.content);

const deleteTeacherDiaryComment = async (_: unknown, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.deleteTeacherDiaryComment(args.id);

const reviewWorkday = async (_: unknown, args: { internshipId: string, entryId: string, status?: string | null, comment?: string | null }, context) =>
    context.dataSources.studentManagementAPI.reviewWorkday(args.internshipId, args.entryId, args.status ?? null, args.comment);

const setCompetenceObservation = async (_: unknown, args: { internshipId: string, competenceId: string, demonstrated: boolean, comment?: string | null }, context) =>
    context.dataSources.studentManagementAPI.setCompetenceObservation(args.internshipId, args.competenceId, args.demonstrated, args.comment ?? null);

const approveWorkdays = async (_: unknown, args: { internshipId: string, entryIds: string[] }, context) =>
    context.dataSources.studentManagementAPI.approveWorkdays(args.internshipId, args.entryIds);

const revokeJobSupervisorAccess = async (_: unknown, args: { jobSupervisorId: string }, context) => {
    const data = await postToMagicLinkApi("/revoke", { jobSupervisorId: args.jobSupervisorId, teacherId: context.user?.id });
    return { status: 200, success: true, revokedSessions: data.revokedSessions };
};

const markNotificationAsRead = async (parent, args, context, info) => {
    const response = await axios.post(process.env.INTERNAL_NOTIFICATION_SERVER_URL + `/notifications/${args.id}/mark_as_read`, {}, {
        headers: {
            "Authorization": context.token
        }
    });

    return response.data;
}

const assignTeachingProject = async (parent, args, context, info) => {
    console.log('assignTeachingProject args:', args)
    return await context.dataSources.studentManagementAPI.assignTeachingProject(args)
}

const unassignTeachingProject = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.unassignTeachingProject(args)
}

const updateTeachingProjectAssigns = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateTeachingProjectAssigns(args)
}

const assignStudentGroups = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.assignStudentGroups(args)
}

const unassignStudentGroups = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.unassignStudentGroups(args)
}

const updateStudentGroupAssigns = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateStudentGroupAssigns(args)
}

const assignTags = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.assignTags(args)
}

const unassignTags = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.unassignTags(args)
}

const updateTagAssigns = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateTagAssigns(args)
}

const updateTeachingQualificationUnitAssigns = async (parent, args, context, info) => {
    return await context.dataSources.studentManagementAPI.updateTeachingQualificationUnits(args);
}

const updateFollowedPartAssigns = async (_, args, context) => {
    return await context.dataSources.studentManagementAPI.updateFollowedParts(args);
}

// Always the user's own profile: the id is the token's.
const updateProfile = async (_, args: { profile: Record<string, unknown> }, context) =>
    context.dataSources.studentManagementAPI.updateProfile(Number(context.user?.id), args.profile);

const markStudentProjectsDone = async (_, args: { studentId: string; projectIds: string[]; note?: string | null; acknowledgeCompetences?: boolean | null }, context) =>
    context.dataSources.studentManagementAPI.markStudentProjectsDone(args.studentId, args);

const setStudentAdvisor = async (_, args: { studentId: string; advisorId?: string | null }, context) =>
    context.dataSources.studentManagementAPI.setStudentAdvisor(args.studentId, args.advisorId ?? null);

const setGroupAdvisor = async (_, args: { groupId: string; advisorId?: string | null }, context) =>
    context.dataSources.studentManagementAPI.setGroupAdvisor(args.groupId, args.advisorId ?? null);

const setInactivityAlertDays = async (_, args: { studentId: string; days: number }, context) =>
    context.dataSources.studentManagementAPI.setInactivityAlertDays(args.studentId, args.days);

const addHoksDiscussion = async (_, args: { studentId: string; date: string }, context) =>
    context.dataSources.studentManagementAPI.addHoksDiscussion(args.studentId, args.date);

const removeHoksDiscussion = async (_, args: { studentId: string; discussionId: string }, context) =>
    context.dataSources.studentManagementAPI.removeHoksDiscussion(args.studentId, args.discussionId);

const saveStudySchedule = async (_, args: { studentId: string; schedule: object }, context) =>
    context.dataSources.studentManagementAPI.saveStudySchedule(args.studentId, args.schedule);

const removeStudySchedule = async (_, args: { studentId: string }, context) =>
    context.dataSources.studentManagementAPI.removeStudySchedule(args.studentId);

const logStudyCertificate = async (_, args: { studentId: string }, context) =>
    context.dataSources.studentManagementAPI.logStudyCertificate(args.studentId);

const setDemoDeadline = async (_, args: { studentId: string; projectId: string; deadline?: string | null }, context) =>
    context.dataSources.studentManagementAPI.setDemoDeadline(args.studentId, args.projectId, args.deadline ?? null);

const addSchoolHolidays = async (_, args: { holidays: object[] }, context) =>
    context.dataSources.studentManagementAPI.addSchoolHolidays(args.holidays);

const updateSchoolHoliday = async (_, args: { id: string; holiday: object }, context) =>
    context.dataSources.studentManagementAPI.updateSchoolHoliday(args.id, args.holiday);

const removeSchoolHoliday = async (_, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.removeSchoolHoliday(args.id);

type InstructionInput = { title: string; category?: string | null; content: string; audience?: string | null };

const createInstruction = async (_, args: { instruction: InstructionInput }, context) =>
    context.dataSources.studentManagementAPI.createInstruction(args.instruction);

const updateInstruction = async (_, args: { id: string; instruction: InstructionInput }, context) =>
    context.dataSources.studentManagementAPI.updateInstruction(args.id, args.instruction);

const deleteInstruction = async (_, args: { id: string }, context) =>
    context.dataSources.studentManagementAPI.deleteInstruction(args.id);

export const Mutation = {
    updateProfile,
    createInstruction,
    updateInstruction,
    deleteInstruction,
    setStudentAdvisor,
    markStudentProjectsDone,
    setGroupAdvisor,
    setInactivityAlertDays,
    addHoksDiscussion,
    removeHoksDiscussion,
    saveStudySchedule,
    removeStudySchedule,
    logStudyCertificate,
    addSchoolHolidays,
    setDemoDeadline,
    updateSchoolHoliday,
    removeSchoolHoliday,
    login,
    devLogin,
    setStudentQualificationTitle,
    setStudentQualificationCompletion,
    launchExternalService,
    openSampleStudent,
    resetSampleStudent,
    sendFeedback,
    createFeedbackIssue,
    closeFeedback,
    reopenFeedback,
    addExternalService,
    updateExternalService,
    removeExternalService,
    assignQualificationUnitToStudent,
    unassignQualificationUnitFromStudent,
    requestMagicLink,
    verifyMagicLink,
    requestJobSupervisorCode,
    verifyJobSupervisorCode,
    revokeJobSupervisorAccess,
    createDiaryComment,
    updateDiaryComment,
    deleteDiaryComment,
    reviewWorkday,
    createTeacherDiaryComment,
    updateTeacherDiaryComment,
    deleteTeacherDiaryComment,
    approveWorkdays,
    setCompetenceObservation,
    setUpStudent,
    createProject,
    createPart,
    updateProject,
    changeProjectStatus,
    updateStudentProject,
    updatePart,
    deleteParts,
    syncQualifications,
    setQualificationUnitActive,
    createLocalQualificationUnit,
    updateLocalQualificationUnit,
    deleteLocalQualificationUnit,
    addUnitsFromOtherQualification,
    removeUnitFromOtherQualification,
    importLegacyThemeDays,
    importLegacyProjects,
    updatePartOrder,
    updatePartProjectOrder,
    createProjectTag,
    createProjectTags,
    assignProjectToStudent,
    unassignProjectFromStudent,
    createWorktimeEntry,
    deleteWorktimeEntry,
    updateWorktimeEntry,
    setWorktimeReminderDays,
    setTeacherRole,
    convertLegacyLinks,
    saveQuiz,
    submitQuizAttempt,
    unlockTest,
    removeTestUnlock,
    formProjectTeam,
    createExternalKey,
    logView,
    joinProjectTeam,
    leaveProjectTeam,
    moveTeamMember,
    removeTeamMember,
    acknowledgeCompetences,
    removeCompetenceAcknowledgement,
    acknowledgeQualificationUnit,
    removeQualificationUnitAcknowledgement,
    archiveTeacher,
    restoreTeacher,
    markNotificationAsRead,
    assignTeachingProject,
    unassignTeachingProject,
    updateTeachingProjectAssigns,
    assignStudentGroups,
    unassignStudentGroups,
    updateStudentGroupAssigns,
    assignTags,
    unassignTags,
    updateTagAssigns,
    updateTeachingQualificationUnitAssigns,
    updateFollowedPartAssigns,
}
