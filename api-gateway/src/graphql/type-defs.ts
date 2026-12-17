const newLocal = `#graphql
    scalar DateTime

    directive @authenticated on FIELD_DEFINITION
    directive @authenticatedAsTeacher on FIELD_DEFINITION
    directive @authenticatedAsStudent on FIELD_DEFINITION
    directive @authenticatedAsJobSupervisor on FIELD_DEFINITION


    # --- Enums ---
    
    enum AuthorityScope {
        STUDENT
        TEACHER
        JOB_SUPERVISOR
        ADMIN
    }

    enum UserType {
        STUDENT
        TEACHER
        JOB_SUPERVISOR
    }
    enum ProjectStatus {
        WORKING
        RETURNED
        ACCEPTED
        REJECTED
    }

    enum QualificationCompletion {
        FULL_COMPLETION
        PARTIAL_COMPLETION
    }


    # --- Types ---

    type AuthResponse {
        token: String!
    }
    
    # should use status wrapper type for responses
    type Empty {
        status: String!
    }

    type LocalizedString {
        fi: String
        en: String
        sv: String
    }

    type QualificationTitle {
        id: Int
        name: String
        mandatoryUnits: [QualificationUnit!]!
    }

    "One ePerusteet peruste (a version of a qualification)."
    type Qualification {
        id: Int!
        name: String
        diaarinumero: String
        "Koulutuskoodi, e.g. 341102. Same for every version of the qualification."
        educationCode: String
        validFrom: DateTime
        validUntil: DateTime
        "Students who started on this peruste may finish on it until this date."
        transitionEndsAt: DateTime
        "When the peruste was last imported from ePerusteet."
        syncedAt: DateTime
        unitCount: Int
        titleCount: Int
        "Tutkintonimikkeet of this peruste."
        titles: [QualificationTitle!]!
        "Vocational units of this peruste, with scope and isMandatory as defined in it."
        units: [QualificationUnit!]!
    }

    type VocationalCompetenceRequirementDescription {
        id: Int!
        # should use LocalizedString
        description: String!
    }

    type VocationalCompetenceRequirementGroup {
        id: Int!
        title: String!
        requirements: [VocationalCompetenceRequirementDescription!]!
    }

    type QualificationUnit {
        id: Int!
        name: String!
        "Laajuus in osaamispisteet (osp). For a student's units, as defined in the student's peruste."
        scope: Int
        "Only in Qualification.units: mandatory for every student of the qualification."
        isMandatory: Boolean
        "false: taken out of use by a teacher (not offered here); hidden when choosing units."
        isActive: Boolean
        "Paikallisesti tarjottava tutkinnon osa created in OSSI (not from ePerusteet)."
        isLocal: Boolean
        "Only in Query.qualificationUnit: perusteet the unit belongs to."
        qualificationIds: [Int!]
        "Only in Qualification.units: added by a teacher (local unit or from another qualification)."
        isAdded: Boolean
        "For a unit taken from another qualification: name and ePerusteet id of its peruste."
        borrowedFromName: String
        borrowedFromPerusteId: Int
        competenceRequirementGroups: [VocationalCompetenceRequirementGroup!]!
        parts: [QualificationUnitPart!]!
    }

    type QualificationUnitForInternship {
        id: Int
        name: String
    }

    type QualificationUnitPart {
        id: Int!
        name: String!
        description: String!
        materials: String!
        projects: [QualificationProject!]!
        parentQualificationUnit: QualificationUnit!
    }

    type QualificationProjectTag {
        id: Int!
        name: String!
    }

    "The type of a project (issue #82)."
    enum ProjectType {
        NORMAL
        QUICK_TEST
        GROUP
        TEST
        EXTERNAL
        "A qualification unit's näyttö: opens once the unit's other projects are accepted."
        DEMO
    }

    "A quick test's question; isCorrect only for teachers."
    type QuizOption {
        id: ID!
        text: String!
        isCorrect: Boolean
    }

    "A multiple choice question, or an open one a teacher reviews (only in a test, #83)."
    enum QuizQuestionType {
        CHOICE
        OPEN
    }

    type QuizQuestion {
        id: ID!
        type: QuizQuestionType!
        text: String!
        "Several right answers: choose all that apply."
        multiple: Boolean!
        options: [QuizOption!]!
    }

    type QuizResponse {
        success: Boolean!
        status: Int!
        message: String
        passPercent: Int
        questions: [QuizQuestion!]
    }

    "One question of an attempt, with the texts as they were answered."
    type QuizAttemptAnswer {
        questionId: ID!
        question: String!
        chosen: [String!]!
        "null for an open question: a teacher reviews it."
        correct: Boolean
        open: Boolean
        "The answer to an open question."
        text: String
    }

    type QuizAttempt {
        id: ID!
        score: Int!
        correctCount: Int!
        questionCount: Int!
        passed: Boolean!
        answers: [QuizAttemptAnswer!]!
        createdAt: DateTime!
    }

    type QuizAttemptResponse {
        success: Boolean!
        status: Int!
        message: String
        passPercent: Int
        "Osaamiset acknowledged when the quick test was passed (#62)."
        acknowledged: Int
        "A passed test with open questions waits for a teacher's review (#83)."
        awaitingReview: Boolean
        attempt: QuizAttempt
    }

    type QuizAttemptsResponse {
        success: Boolean!
        status: Int!
        message: String
        attempts: [QuizAttempt!]
    }

    type SaveQuizResponse {
        success: Boolean!
        status: Int!
        message: String
        questionCount: Int
        passPercent: Int
    }

    input QuizOptionInput {
        text: String!
        isCorrect: Boolean
    }

    input QuizQuestionInput {
        type: QuizQuestionType
        text: String!
        options: [QuizOptionInput!]!
    }

    input QuizAnswerInput {
        questionId: ID!
        optionIds: [ID!]
        "The answer to an open question."
        text: String
    }

    "A group work's team (#84): waiting for team mates, or started."
    type ProjectTeam {
        id: ID!
        status: String!
        members: [ProjectTeamMember!]!
        createdAt: DateTime
        startedAt: DateTime
    }

    type ProjectTeamMember {
        studentId: ID!
        firstName: String
        lastName: String
        groupName: String
    }

    "A team in the teachers' overview of group works, with its project (#84)."
    type GroupWorkTeam {
        id: ID!
        status: String!
        members: [ProjectTeamMember!]!
        createdAt: DateTime
        startedAt: DateTime
        project: GroupWorkProject!
    }

    type GroupWorkProject {
        id: ID!
        name: String
        groupMin: Int!
        groupMax: Int!
    }

    type GroupWorkTeamsResponse {
        success: Boolean!
        status: Int!
        message: String
        teams: [GroupWorkTeam!]
    }

    type ActivityUser {
        id: ID!
        firstName: String
        lastName: String
        scope: String
    }

    type ActivityTarget {
        id: ID!
        "Null when the project or theme has been removed."
        name: String
    }

    "An entry of the activity log (#93)."
    type ActivityEntry {
        id: ID!
        createdAt: DateTime!
        "e.g. LOGIN, PROJECT_START, PROJECT_VIEW"
        action: String!
        "Who did it; null for the system."
        user: ActivityUser
        "The user it concerns, e.g. the student of the project."
        subject: ActivityUser
        project: ActivityTarget
        part: ActivityTarget
        "Extra information as a JSON string, e.g. a score or a status."
        details: String
    }

    type ActivityLogResponse {
        success: Boolean!
        status: Int!
        message: String
        total: Int
        page: Int
        pageSize: Int
        entries: [ActivityEntry!]
    }

    type LogViewResponse {
        success: Boolean!
        status: Int!
        message: String
        "False when the same view was logged within the last minute."
        logged: Boolean
    }

    "A result an external system sent for an external task (#85); error tells why one was refused."
    type ExternalResult {
        id: ID!
        createdAt: DateTime!
        studentEmail: String
        studentId: ID
        studentName: String
        passed: Boolean
        score: Float
        details: String
        url: String
        error: String
    }

    type ExternalResultsResponse {
        success: Boolean!
        status: Int!
        message: String
        "The last characters of the project's key, to recognise it."
        keyHint: String
        keyCreatedAt: DateTime
        results: [ExternalResult!]
    }

    type ExternalKeyResponse {
        success: Boolean!
        status: Int!
        message: String
        "The new key, shown only now."
        key: String
        hint: String
    }

    type ProjectTeamsResponse {
        success: Boolean!
        status: Int!
        message: String
        groupMin: Int
        groupMax: Int
        "The requesting student's team."
        myTeamId: ID
        teams: [ProjectTeam!]
    }

    type ProjectTeamResponse {
        success: Boolean!
        status: Int!
        message: String
        "The team started (or was started before) when the student joined."
        started: Boolean
        team: ProjectTeam
    }

    "Whether a test is open to a student (#83), and what is still to do."
    type TestAccess {
        open: Boolean!
        "STARTED, TEACHER, THEME_DONE or COMPETENCES when open; for a näyttö (DEMO) UNIT_DONE or UNIT_ACKNOWLEDGED."
        reason: String
        missingProjects: [TestMissingProject!]!
        missingCompetences: Int!
    }

    type TestMissingProject {
        id: ID!
        name: String
    }

    type TestAccessResponse {
        success: Boolean!
        status: Int!
        message: String
        open: Boolean
        reason: String
        missingProjects: [TestMissingProject!]
        missingCompetences: Int
    }

    type TestUnlock {
        id: ID!
        studentId: ID
        studentName: String
        groupId: ID
        groupName: String
        createdAt: DateTime!
    }

    type TestUnlocksResponse {
        success: Boolean!
        status: Int!
        message: String
        unlocks: [TestUnlock!]
    }

    type TestUnlockResponse {
        success: Boolean!
        status: Int!
        message: String
        id: ID
    }

    type QualificationProject {
        id: ID!
        name: String!
        description: String!
        duration: String!
        materials: String!
        isActive: Boolean!
        includedInQualificationUnitParts: [QualificationUnitPart!]!
        competenceRequirements: [VocationalCompetenceRequirementDescription!]!
        "Number of osaamiset linked to the project; 0 is shown to teachers as a gap (issue #80)."
        competenceCount: Int!
        "How the project is done and checked (issue #82)."
        type: ProjectType!
        "A quick test is passed with at least this percentage of right answers."
        passPercent: Int!
        "For a student, whether a test (type TEST) is open to them (#83); null otherwise."
        testAccess: TestAccess
        "A group work's team size (#84): it starts with groupMin members, at most groupMax."
        groupMin: Int!
        groupMax: Int!
        tags: [QualificationProjectTag!]!
    }

    type WorktimeEntry{
        startDate: DateTime
        endDate: DateTime
        description: String
        id:ID
        "Empty for general study time."
        projectId: ID
        "The project of the entry; empty for general study time. Given by worktimeEntries."
        project: WorktimeProject
        durationMinutes: Int
        "A workday of an internship (työpäiväkirja); the description is then the diary text, HTML."
        internshipId: ID
        "Given by worktimeEntries."
        internship: WorktimeInternship
        "The job supervisor's comments on a workday, oldest first. Given by worktimeEntries."
        comments: [DiaryComment!]
        "The job supervisor's decision on a workday of an internship; empty = not reviewed yet."
        reviewStatus: WorkdayReviewStatus
        reviewedAt: DateTime
        "Empty when not reviewed or the reviewer has been removed."
        reviewedBy: DiaryCommentAuthor
    }

    "An approved workday cannot be changed; changing a rejected one makes it unreviewed again."
    enum WorkdayReviewStatus {
        APPROVED
        REJECTED
    }

    type WorktimeInternship {
        id: ID!
        workplaceName: String
    }

    "A comment on a workday of the internship diary. The content is HTML."
    type DiaryComment {
        id: ID!
        content: String!
        createdAt: DateTime!
        updatedAt: DateTime!
        "Empty when the writer has been removed."
        author: DiaryCommentAuthor
    }

    type DiaryCommentAuthor {
        id: ID!
        firstName: String!
        lastName: String!
        "Of a diary comment's writer: JOB_SUPERVISOR or TEACHER. Empty elsewhere."
        role: String
    }

    type DiaryCommentResponse {
        status: Int!
        success: Boolean!
        message: String
        comment: DiaryComment
    }

    type SupervisorPerson {
        id: ID!
        firstName: String!
        lastName: String!
        email: String
    }

    type SupervisorWorkplace {
        id: ID!
        name: String!
    }

    type SupervisorQualificationUnit {
        id: ID!
        name: String!
    }

    "A workday of the internship diary, as the job supervisor sees it."
    type SupervisorWorkday {
        id: ID!
        startDate: DateTime!
        endDate: DateTime!
        "The diary text, HTML."
        description: String
        durationMinutes: Int!
        "Empty = not reviewed yet."
        reviewStatus: WorkdayReviewStatus
        reviewedAt: DateTime
        reviewedBy: DiaryCommentAuthor
        comments: [DiaryComment!]!
    }

    type SupervisorWorkdayResponse {
        status: Int!
        success: Boolean!
        message: String
        entry: SupervisorWorkday
    }

    type ApproveWorkdaysResponse {
        status: Int!
        success: Boolean!
        message: String
        "How many workdays were approved."
        approved: Int
    }

    "An internship of a student the job supervisor supervises."
    type SupervisorInternship {
        id: ID!
        startDate: DateTime
        endDate: DateTime
        info: String
        student: SupervisorPerson
        teacher: SupervisorPerson
        workplace: SupervisorWorkplace
        qualificationUnit: SupervisorQualificationUnit
        totalMinutes: Int!
        workdayCount: Int!
        "Workdays the job supervisor has not approved or rejected yet."
        unreviewedCount: Int!
        lastEntryAt: DateTime
        "Newest first. Given by supervisorInternship."
        entries: [SupervisorWorkday!]
    }

    "CURRENT from the first to the last day (in Finland), UPCOMING before it (also without dates), ENDED after it."
    enum InternshipStatus {
        CURRENT
        UPCOMING
        ENDED
    }

    type InternshipOverviewStudent {
        id: ID!
        firstName: String!
        lastName: String!
        groupName: String
    }

    type InternshipOverviewJobSupervisor {
        id: ID!
        firstName: String!
        lastName: String!
        email: String
        phoneNumber: String
    }

    "An internship in the list of all internships, for teachers."
    type InternshipOverview {
        id: ID!
        startDate: DateTime
        endDate: DateTime
        status: InternshipStatus!
        student: InternshipOverviewStudent
        workplace: SupervisorWorkplace
        jobSupervisor: InternshipOverviewJobSupervisor
        teacher: SupervisorPerson
        qualificationUnit: SupervisorQualificationUnit
        workdayCount: Int!
        "Workdays the job supervisor has not approved or rejected yet."
        unreviewedCount: Int!
        lastEntryAt: DateTime
    }

    type AllInternshipsResponse {
        status: Int!
        success: Boolean!
        message: String
        "Newest first."
        internships: [InternshipOverview!]
    }

    type SupervisorInternshipsResponse {
        status: Int!
        success: Boolean!
        message: String
        internships: [SupervisorInternship!]
    }

    type SupervisorInternshipResponse {
        status: Int!
        success: Boolean!
        message: String
        internship: SupervisorInternship
    }

    type WorktimeProject {
        id: ID!
        name: String
    }

    "A returned project waiting for the teacher's review."
    type ProjectToReview {
        student: ProjectToReviewStudent!
        project: WorktimeProject!
        "The themes the project is in."
        themes: [ProjectToReviewTheme!]!
        returnedAt: DateTime
        "Worktime logged to the project."
        worktimeMinutes: Int!
    }

    type ProjectToReviewStudent {
        id: ID!
        firstName: String!
        lastName: String!
        groupName: String
    }

    type ProjectToReviewTheme {
        id: ID!
        name: String
    }

    type ProjectsToReviewResponse {
        success: Boolean!
        status: Int!
        message: String
        "Oldest return first."
        projects: [ProjectToReview!]
    }

    type WorktimeEntriesResponse {
        success: Boolean!
        status: Int!
        message: String
        "Newest first."
        entries: [WorktimeEntry!]
        totalMinutes: Int
    }

    "An open project of the student without worktime for some weekdays."
    type WorktimeReminderProject {
        projectId: ID!
        name: String
        lastEntryAt: DateTime
        weekdaysWithoutWorktime: Int!
    }

    "An internship going on without a workday in the diary for some weekdays."
    type WorktimeReminderInternship {
        internshipId: ID!
        workplaceName: String
        "The end of the last workday; empty when there is none."
        lastEntryAt: DateTime
        weekdaysWithoutWorktime: Int!
    }

    type WorktimeRemindersResponse {
        success: Boolean!
        status: Int!
        message: String
        "After how many weekdays the student is reminded; 0 or empty = no reminder."
        reminderDays: Int
        projects: [WorktimeReminderProject!]
        internships: [WorktimeReminderInternship!]
    }

    type WorktimeReminderDaysResponse {
        success: Boolean!
        status: Int!
        message: String
        reminderDays: Int
    }

    "The teacher who reviewed a student's project."
    type ProjectReviewer {
        id: ID!
        firstName: String!
        lastName: String!
    }

    type AssignedProjects {
        projectId: ID
        projectStatus: ProjectStatus
        startDate: DateTime
        deadlineDate: DateTime
        projectPlan: String
        projectReport: String
        teacherComment: String
        "When the student last returned the project for review."
        returnedAt: DateTime
        "When a teacher last accepted the project or returned it for corrections."
        reviewedAt: DateTime
        reviewedBy: ProjectReviewer
        parentProject: QualificationProject
        worktimeEntries: [WorktimeEntry!]
    }

    type AssignedProject {
        projectId: ID
        projectStatus: ProjectStatus
        startDate: DateTime
        deadlineDate: DateTime
        projectPlan: String
        projectReport: String
        teacherComment: String
        "When the student last returned the project for review."
        returnedAt: DateTime
        "When a teacher last accepted the project or returned it for corrections."
        reviewedAt: DateTime
        reviewedBy: ProjectReviewer
        parentProject: QualificationProject
        worktimeEntries: [WorktimeEntry!]
    }

    interface User { 
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        archived: Boolean!
    }

    type Student implements User {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        archived: Boolean!
        groupId: String!
        qualificationCompletion: QualificationCompletion
        studyingQualification: Qualification
        studyingQualificationTitle: QualificationTitle
        assignedQualificationUnits: [QualificationUnit!]
        assignedProjects: [AssignedProjects!]
        assignedProjectSingle(projectId:ID!): AssignedProjectSingleResponse!
        "The vastuuohjaaja; given only in the list of students (students), elsewhere null."
        advisor: PersonName
        "The student's units done by their osaamiset: all acknowledged, or the whole unit acknowledged."
        completedQualificationUnitIds: [ID!]
        "A mallioppilas: a sample student for showing OSSI, not a real student."
        isSample: Boolean
    }

    type StudentForInternship {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
    }

    "A teacher's role: ADMIN also the curriculum and roles, TEACHER reviews projects, COUNSELOR (opo) follows students and edits HOKS, PENDING waits for approval."
    enum TeacherRole {
        ADMIN
        TEACHER
        COUNSELOR
        PENDING
    }

    "How a student showed an osaaminen: with a project, recognised earlier competence, or in an internship."
    enum CompetenceMethod {
        PROJECT
        RECOGNITION
        WORKPLACE
    }

    type CompetenceAcknowledger {
        id: ID!
        firstName: String!
        lastName: String!
    }

    "An osaaminen acknowledged for a student."
    type StudentCompetence {
        competenceRequirementId: ID!
        "The osaaminen (ammattitaitovaatimus)."
        competence: String
        method: CompetenceMethod!
        "E.g. the grounds of a recognition."
        description: String
        project: WorktimeProject
        internship: CompetenceInternship
        "Set when acknowledged with the whole unit."
        unitCompletionId: ID
        acknowledgedBy: CompetenceAcknowledger
        acknowledgedAt: DateTime!
    }

    type CompetenceInternship {
        id: ID!
        workplaceName: String
    }

    "A whole qualification unit acknowledged for a student, e.g. completed at another school."
    type StudentUnitCompletion {
        id: ID!
        qualificationUnitId: ID!
        unitName: String
        method: CompetenceMethod!
        description: String
        acknowledgedBy: CompetenceAcknowledger
        acknowledgedAt: DateTime!
    }

    type StudentCompetencesResponse {
        success: Boolean!
        status: Int!
        message: String
        competences: [StudentCompetence!]
        unitCompletions: [StudentUnitCompletion!]
        "The job supervisors' observations of the osaamiset in the student's internships, newest first."
        observations: [CompetenceObservation!]
    }

    "A job supervisor's observation of an osaaminen in an internship. Not an acknowledgement: a teacher acknowledges the osaaminen."
    type CompetenceObservation {
        competenceRequirementId: ID!
        internshipId: ID!
        "Shown at work."
        demonstrated: Boolean!
        "HTML."
        comment: String
        "Empty when the writer has been removed."
        author: DiaryCommentAuthor
        "Given with studentCompetences."
        workplaceName: String
        createdAt: DateTime!
        updatedAt: DateTime!
    }

    "How and when the student gained an osaaminen, as the job supervisor sees it (not the grounds)."
    type SupervisorCompetenceAcknowledgement {
        method: CompetenceMethod!
        acknowledgedAt: DateTime!
        "Gained in this internship."
        thisInternship: Boolean!
    }

    type SupervisorCompetence {
        id: ID!
        description: String
        "Empty when not gained yet."
        acknowledgement: SupervisorCompetenceAcknowledgement
        "This internship's observation; empty when none."
        observation: CompetenceObservation
    }

    type SupervisorCompetenceGroup {
        id: ID!
        title: String
        requirements: [SupervisorCompetence!]!
    }

    type SupervisorPeruste {
        "The ePerusteet id of the peruste."
        id: ID!
        name: String
    }

    type SupervisorCompetenceUnit {
        id: ID!
        name: String
        "Empty for a local unit."
        peruste: SupervisorPeruste
    }

    type SupervisorUnitCompletion {
        method: CompetenceMethod!
        acknowledgedAt: DateTime!
    }

    "The osaamiset of the internship's qualification unit, in ePerusteet order."
    type SupervisorCompetences {
        unit: SupervisorCompetenceUnit!
        "Set when the whole unit has been acknowledged."
        unitCompletion: SupervisorUnitCompletion
        groups: [SupervisorCompetenceGroup!]!
    }

    type SupervisorCompetencesResponse {
        status: Int!
        success: Boolean!
        message: String
        "Empty when the internship has no qualification unit."
        competences: SupervisorCompetences
    }

    type CompetenceObservationResponse {
        status: Int!
        success: Boolean!
        message: String
        "Empty when the observation was removed (not shown and no comment)."
        observation: CompetenceObservation
    }

    type AcknowledgeResponse {
        success: Boolean!
        status: Int!
        message: String
        "Osaamiset acknowledged now."
        acknowledged: Int
        "Osaamiset of the unit that were already acknowledged (they keep their acknowledgement)."
        alreadyAcknowledged: Int
    }

    "An old OSSI link that was not converted to an OSSI 2 link."
    type UnresolvedLegacyLink {
        "theme or project"
        kind: String!
        id: ID!
        name: String
        "description or materials"
        field: String!
        href: String!
        text: String
        reason: String!
    }

    type ConvertLegacyLinksResponse {
        success: Boolean!
        status: Int!
        message: String
        dryRun: Boolean
        "Links converted (or that would be, in a dry run)."
        convertedLinks: Int
        "Theme and project texts changed."
        changedTexts: Int
        unresolvedLinks: [UnresolvedLegacyLink!]
    }

    "A staff member and their role, for admins."
    type StaffMember {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        role: TeacherRole!
        "Rejected: cannot log in."
        archived: Boolean!
    }

    type StaffResponse {
        success: Boolean!
        status: Int!
        message: String
        staff: [StaffMember!]
    }

    type StaffMemberResponse {
        success: Boolean!
        status: Int!
        message: String
        staff: StaffMember
    }

    type Teacher implements User {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        archived: Boolean!
        role: TeacherRole
        teachingQualification: Qualification
        teachingQualificationTitle: QualificationTitle
    }

    type TeacherForInternship {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
    }

    type ProjectReturnNotification {
        id: ID!
        project: QualificationProject!
        "The student who returned the project."
        projectSubmitterStudentId: ID!
        "The student who returned the project, with name and group."
        student: ProjectToReviewStudent
        hasBeenRead: Boolean!
        time: DateTime!
    }

    type ProjectUpdateNotification {
        id: ID! 
        project: QualificationProject!
        updateMessage: String!
        hasBeenRead: Boolean!
        time: DateTime!
    }

    type ProjectStatusChangeNotification {
        id: ID! 
        project: QualificationProject!
        message: String!
        status: ProjectStatus!
        teacherComment: String
        hasBeenRead: Boolean!
        time: DateTime!
    }

    type Subscription {
        messageReceived(conversationId: ID!): Message!
        conversationUpdated(userId: ID!): Conversation!
    }

    type Message {
        id: ID!
        conversationId: ID!
        sender: User!
        content: String!
        readBy: [User!]!
        createdAt: String!
    }

    type Conversation {
        id: ID!
        participants: [User!]!
        lastMessage: Message
        createdAt: String!
    }

    type Workplace {
        id: ID!
        name: String!
    }

    type WorkplaceWithJobSupervisor {
        id: ID!
        name: String!
        jobSupervisors: [JobSupervisorWithoutWorkplace]!
    }

    type InternshipForWorkplace {
        id: ID!
        startDate: DateTime!
        endDate: DateTime!
        info: String
        student: StudentForInternship! 
        jobSupervisor: JobSupervisorWithoutWorkplace!
        teacher: TeacherForInternship!
    }

    type WorkplaceWithInternships {
        id: ID!
        name: String!
        jobSupervisors: [JobSupervisorWithoutWorkplace!]
        internships: [InternshipForWorkplace!]
    }

    type WorkplaceForInternship {
        id: ID!
        name: String!
        jobSupervisor: JobSupervisorWithoutWorkplace
    }

    type Internship {
        id: ID!
        startDate: DateTime
        endDate: DateTime
        info: String
        teacher: TeacherForInternship
        workplace: WorkplaceForInternship
        qualificationUnit: QualificationUnitForInternship
    }

    type InternshipForJobSupervisor {
        id: ID!
        startDate: DateTime
        endDate: DateTime
        info: String
        teacher: TeacherForInternship
        student: StudentForInternship
        qualificationUnit: QualificationUnitForInternship
    }

    type WorkplaceForJobSupervisor {
        id: ID!
        name: String!
        internships: [InternshipForWorkplace!]
    }

    type JobSupervisor implements User {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        phoneNumber: String
        archived: Boolean!
        workplace: Workplace
        internships: [InternshipForJobSupervisor!]
    }

    type JobSupervisorWithoutWorkplace {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        phoneNumber: String
    }

    type StudentGroup {
        id: ID!
        "The group's name."
        groupId: String!
        "Given by studentGroups."
        studentCount: Int
    }

    type StudentGroupsResponse {
        success: Boolean!
        status: Int!
        message: String
        studentGroups: [StudentGroup!]
    }

    type QualificationUnitForTeacher {
        id: ID!,
        "None for a local unit made in OSSI."
        qualificationId: ID
        name: String!
        scope: Int
    }

    "A theme a teacher follows."
    type FollowedPart {
        id: ID!
        name: String
        qualificationUnitId: Int
    }

    "A user's profile: a teacher's contact details and booking link, a student's GitHub, a home page and free text (HTML). A teacher's profile is seen by all users, a student's by the teachers and the student."
    type UserProfile {
        userId: ID!
        firstName: String!
        lastName: String!
        email: String
        "STUDENT or TEACHER."
        scope: String!
        "A teacher's role: ADMIN, TEACHER or COUNSELOR."
        teacherRole: String
        "A student's group."
        groupName: String
        "In teacherProfiles for a student: the teacher follows the student's group."
        ownGroup: Boolean
        about: String
        contactInfo: String
        "As written, e.g. 040 123 4567."
        phone: String
        bookingUrl: String
        githubUrl: String
        websiteUrl: String
        updatedAt: DateTime
    }

    input UserProfileInput {
        "HTML; empty clears it."
        about: String
        contactInfo: String
        "Digits, spaces, + - and parentheses, 5-15 digits; empty clears it."
        phone: String
        "http(s) addresses; https:// is added when missing."
        bookingUrl: String
        "A GitHub address or user name."
        githubUrl: String
        websiteUrl: String
    }

    #--- End of Types ---


    # --- Unions ---

    "A user's first login, for the admins: a student or a staff member waiting for approval."
    type NewUserNotification {
        id: ID!
        userId: ID!
        scope: String!
        name: String!
        email: String
        groupName: String
        message: String!
        hasBeenRead: Boolean!
        time: DateTime!
    }

    "A job supervisor commented on a workday of the student's internship diary. The comment is read on the diary page."
    type DiaryCommentNotification {
        id: ID!
        internshipId: ID!
        entryId: ID!
        "The day of the workday."
        entryDate: DateTime!
        supervisorName: String!
        workplaceName: String
        message: String!
        hasBeenRead: Boolean!
        time: DateTime!
    }

    "A change of a theme, unit or project the teacher follows: the theme, project or unit it links to, and what changed."
    type CurriculumUpdateNotification {
        id: ID!
        partId: ID
        unitId: ID
        projectId: ID
        message: String!
        hasBeenRead: Boolean!
        time: DateTime!
    }

    "A vastuuohjaaja's alert of a student: an absence (INACTIVE), a HOKS discussion due (HOKS_DUE) or a näyttö's deadline near (DEMO_DEADLINE, with projectId)."
    type AdvisorAlertNotification {
        id: ID!
        studentId: ID!
        studentName: String!
        groupName: String
        alertKind: String!
        days: Int!
        message: String!
        projectId: ID
        hasBeenRead: Boolean!
        time: DateTime!
    }

    "Palaute: new feedback (for admins), or the sender's feedback was handled (issueUrl when an issue was made)."
    type FeedbackNotification {
        id: ID!
        "NEW (for admins) or HANDLED (for the sender)"
        event: String!
        feedbackId: ID!
        "BUG, IDEA or OTHER"
        feedbackKind: String
        message: String!
        issueUrl: String
        hasBeenRead: Boolean!
        time: DateTime!
    }

    union Notification = ProjectReturnNotification | ProjectUpdateNotification | ProjectStatusChangeNotification | NewUserNotification | DiaryCommentNotification | CurriculumUpdateNotification | AdvisorAlertNotification | FeedbackNotification

    #--- End of Unions


    # --- Responses ---

    type NotificationsResponse {
        success: Boolean!
        status: Int!
        message: String
        notifications: [Notification!]
    }

    type NotificationResponse {
        success: Boolean!
        status: Int!
        message: String
        notification: Notification
    }

    type UnreadNotificationCountResponse {
        success: Boolean!
        status: Int!
        message: String
        count: Int
    }

    type MeResponse {
        success: Boolean!
        status: Int!
        message: String
        user: User
    }

    type AmISetUpResponse {
        success: Boolean!
        status: Int!
        message: String
        amISetUp: Boolean!
    }
    
    type StudentsResponse {
        success: Boolean!
        status: Int!
        message: String
        students: [Student!]
    }

    type StudentResponse {
        success: Boolean!
        status: Int!
        student: Student
    }
    
    type TitlesResponse {
        success: Boolean!
        status: Int!
        message: String
        titles: [QualificationTitle!]
    }
    
    type UnitsResponse {
        success: Boolean!
        status: Int!
        message: String
        units: [QualificationUnit!]
    }
    
    type PartsResponse {
        success: Boolean!
        status: Int!
        message: String
        parts: [QualificationUnitPart!]
    }
    
    type PartResponse {
        success: Boolean!
        status: Int!
        message: String
        part: QualificationUnitPart
    }

    type ProjectResponse {
        success: Boolean!
        status: Int!
        message: String
        project: QualificationProject
    }

    type ProjectsResponse {
        success: Boolean!
        status: Int!
        message: String
        projects: [QualificationProject!]
    }
    
    type ProjectTagsResponse {
        success: Boolean!
        status: Int!
        message: String
        projectTags: [QualificationProjectTag!]
    }

    type StudentAssignResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type StudentProjectUpdateResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type StudentUnassignProjectResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type LoginResponse {
        status: Int!
        success: Boolean!
        message: String
        token: String
    }



    type MagicLinkRequestResponse {
        ok: Boolean!
        "Why the link was not sent, e.g. the job supervisor has no internship going on."
        message: String
    }

    type MagicLinkVerifyResponse {
        ok: Boolean!
        jwt: String
        "When the job supervisor's session ends."
        expiresAt: DateTime
        message: String
    }

    type RevokeJobSupervisorAccessResponse {
        status: Int!
        success: Boolean!
        message: String
        "How many sessions were ended."
        revokedSessions: Int
    }

    "The logged-in job supervisor's session."
    type JobSupervisorSession {
        id: ID!
        firstName: String!
        lastName: String!
        email: String!
        expiresAt: DateTime!
    }

    type JobSupervisorSessionResponse {
        status: Int!
        success: Boolean!
        message: String
        session: JobSupervisorSession
    }

    type SetUpStudentResponse {
        status: Int!
        success: Boolean!
        message: String
    }

    type UpdateStudyPlanResponse {
        status: Int!
        success: Boolean!
        message: String
    }

    type CreatePartResponse {
        status: Int!
        success: Boolean!
        message: String
        part: QualificationUnitPart
    }

    type CreateProjectResponse {
        status: Int!
        success: Boolean!
        message: String
        project: QualificationProject
    }

    type UpdatePartResponse {
        status: Int!
        success: Boolean!
        message: String
        part: QualificationUnitPart
    }

    "What an import from ePerusteet changed in a peruste."
    type QualificationChanges {
        addedUnits: [String!]!
        removedUnits: [String!]!
        addedCompetences: Int!
        removedCompetences: Int!
        addedTitles: [String!]!
        removedTitles: [String!]!
    }

    type QualificationSyncResult {
        perusteId: Int!
        name: String!
        "new, imported (changed), unchanged or failed"
        status: String!
        message: String
        changes: QualificationChanges
    }

    type SyncQualificationsResponse {
        status: Int!
        success: Boolean!
        message: String
        results: [QualificationSyncResult!]
    }

    "A vocational peruste in ePerusteet (for taking units from other qualifications)."
    type EPerusteetQualification {
        id: Int!
        name: String!
        diaarinumero: String
        educationCode: String
        validFrom: DateTime
        validUntil: DateTime
        transitionEndsAt: DateTime
    }

    type EPerusteetCompetenceGroup {
        id: Int!
        title: String!
        requirements: [VocationalCompetenceRequirementDescription!]!
    }

    "A unit of a peruste in ePerusteet."
    type EPerusteetUnit {
        id: Int!
        name: String!
        scope: Int
        isMandatory: Boolean
        "OSSI perusteet the unit already belongs to."
        inQualificationIds: [Int!]!
        competenceRequirementGroups: [EPerusteetCompetenceGroup!]!
    }

    "An old OSSI theme day (teemapäivä) offered for import into an OSSI 2 unit."
    type LegacyThemeDay {
        id: Int!
        name: String!
        "Old unit has the same name as the OSSI 2 unit."
        suggested: Boolean!
        legacyUnitName: String
        legacyCurriculumName: String
        excerpt: String!
        hasMaterials: Boolean!
        attachments: Int!
        "Theme with the same name already in the OSSI 2 unit."
        existingPartId: Int
    }

    type LegacyThemeDaysResponse {
        status: Int!
        success: Boolean!
        message: String
        themeDays: [LegacyThemeDay!]
    }

    "An old OSSI project offered for import into an OSSI 2 theme."
    type LegacyProject {
        id: Int!
        name: String!
        active: Boolean!
        maxDays: Int
        excerpt: String!
        hasMaterials: Boolean!
        attachments: Int!
        "Old skills (osaamiset)."
        skills: [String!]!
        legacyUnitNames: [String!]!
        "The project belongs to an old unit with the same name as the theme's unit."
        suggested: Boolean!
        "Project with the same name already in OSSI 2; it is linked, not created again."
        existingProjectId: Int
        "Already in this theme."
        alreadyLinked: Boolean!
    }

    type LegacyProjectsResponse {
        status: Int!
        success: Boolean!
        message: String
        projects: [LegacyProject!]
    }

    type ImportLegacyThemeDaysResponse {
        status: Int!
        success: Boolean!
        message: String
        createdThemes: Int
        skippedThemes: Int
    }

    type ImportLegacyProjectsResponse {
        status: Int!
        success: Boolean!
        message: String
        createdProjects: Int
        linkedProjects: Int
        competenceLinks: Int
    }

    type AddUnitsFromOtherQualificationResponse {
        status: Int!
        success: Boolean!
        message: String
        createdUnits: Int
        createdLinks: Int
    }

    input LocalCompetenceRequirementInput {
        "Existing ammattitaitovaatimus to keep (and rename); empty for a new one."
        id: ID
        description: String!
    }

    input LocalCompetenceGroupInput {
        "Existing osaamisryhmä to keep; empty for a new one."
        id: ID
        title: String!
        requirements: [LocalCompetenceRequirementInput!]!
    }

    input LocalQualificationUnitInput {
        name: String!
        "Laajuus in osaamispisteet."
        scope: Int
        "Perusteet the unit is offered in."
        qualificationIds: [ID!]!
        groups: [LocalCompetenceGroupInput!]!
    }

    type LocalQualificationUnitResponse {
        status: Int!
        success: Boolean!
        message: String
        unit: QualificationUnit
    }

    type SetQualificationUnitActiveResponse {
        status: Int!
        success: Boolean!
        message: String
        unit: QualificationUnit
    }

    type DeletePartsResponse {
        status: Int!
        success: Boolean!
        message: String
        deletedCount: Int
    }

    type UpdateProjectResponse {
        status: Int!
        success: Boolean!
        message: String
        project: QualificationProject
    }

    type ChangeProjectStatusResponse {
        status: Int!
        success: Boolean!
        message: String,
        "Osaamiset acknowledged with an acceptance (#62)."
        acknowledged: Int
    }

    type UpdatePartOrderResponse {
        status: Int!
        success: Boolean!
        message: String
    }

    type CreateProjectTagResponse {
        status: Int!
        success: Boolean!
        message: String
        tag: QualificationProjectTag
    }

    # update WIP
    type ProjectUpdateResponse {
        status: Int!
        success: Boolean!
        message: String
    }

    type MarkNotificationAsReadResponse {
        status: Int!
        success: Boolean!
        message: String
    }

    type GenericResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type WorktimeEntryResponse {
        success: Boolean!
        status: Int!
        message: String
        entry: WorktimeEntry
    }

    type AssignedProjectSingleResponse { 
        success: Boolean!
        status: Int!
        message: String,
        project(projectId:ID!): AssignedProject
    }

    type UpdateAssignedProjectResponse {
        success: Boolean!
        status:Int!
        project: AssignedProject
    }

    type AssignTeachingProjectResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UnassignTeachingProjectResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UpdateTeachingProjectsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UpdateTeachingProjectAssignsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type AssignedStudentGroupsResponse {
        success: Boolean!
        status: Int!
        studentGroups: [StudentGroup]!
    }

    type AssignStudentGroupsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UnassignStudentGroupsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UpdateStudentGroupAssignsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type AssignedTagsResponse {
        success: Boolean!
        status: Int!
        tags: [QualificationProjectTag]!
    }

    type AssignTagsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UnassignTagsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type UpdateTagAssignsResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type WorkplacesResponse {
        success: Boolean!
        status: Int!
        workplaces: [WorkplaceWithJobSupervisor]!
    }

    type WorkplaceResponse {
        success: Boolean!
        status: Int!
        workplace: WorkplaceWithInternships!
    }

    type CreateWorkplaceResponse {
        success: Boolean!
        status: Int!
        workplace: WorkplaceWithJobSupervisor!
    }

    type EditWorkplaceResponse {
        success: Boolean!
        status: Int!
        editedWorkplace: WorkplaceWithJobSupervisor!
    }

    type DeleteWorkplaceResponse {
        success: Boolean!
        status: Int!
    }

    type InternshipsResponse {
        success: Boolean!
        status: Int!
        internships: [Internship]!
    }

    type CreateInternshipResponse {
        success: Boolean!
        status: Int!
        internship: Internship!
    }

    type DeleteInternshipResponse {
        success: Boolean!
        status: Int!
    }

    type EditInternshipResponse {
        success: Boolean!
        status: Int!
        editedInternship: Internship!
    }

    type AssignJobSupervisorResponse {
        success: Boolean!
        status: Int!
    }

    type UnassignJobSupervisorResponse {
        success: Boolean!
        status: Int!
    }

    type JobSupervisorsResponse {
        success: Boolean!
        status: Int!
        jobSupervisors: [JobSupervisor]!
    }

    type JobSupervisorResponse {
        success: Boolean!
        status: Int!
        jobSupervisor: JobSupervisor!
    }

    type JobSupervisorsWithWorkplaceResponse {
        success: Boolean!
        status: Int!
        jobSupervisors: [JobSupervisorWithoutWorkplace]!
    }

    type UpdateJobSupervisorAssignsResponse {
        success: Boolean!
        status: Int!
        message: String!
    }

    type AssignedProjectsResponse {
        success: Boolean!
        status: Int!
        assignedProjects: [AssignedProject]!
    }

    type CreateJobSupervisorResponse {
        success: Boolean!
        status: Int!
        createdJobSupervisor: JobSupervisorWithoutWorkplace
    }

    type deleteJobSupervisorResponse {
        success: Boolean!
        status: Int!
    }

    type EditJobSupervisorResponse {
        success: Boolean!
        status: Int!
    }

    type AssignedTeachingProjectsResponse {
        success: Boolean!
        status: Int!
        assignedProjects: [QualificationProject]!
    }

    type TeachingQualificationUnitsResponse {
        success: Boolean!
        status: Int!
        qualificationUnits: [QualificationUnitForTeacher]!
    }

    type UpdateTeachingQualificationUnitsResponse {
        success: Boolean!
        status: Int!
        message: String!
    }

    type FollowedPartsResponse {
        success: Boolean!
        status: Int!
        parts: [FollowedPart!]!
    }

    type UserProfileResponse {
        success: Boolean!
        status: Int!
        message: String
        profile: UserProfile
    }

    type UserProfilesResponse {
        success: Boolean!
        status: Int!
        message: String
        profiles: [UserProfile!]
    }

    "A person by name, e.g. a student's vastuuohjaaja."
    type PersonName {
        id: ID!
        firstName: String!
        lastName: String!
    }

    "A HOKS discussion held with a student."
    type HoksDiscussion {
        id: ID!
        "The day, YYYY-MM-DD."
        date: String!
        recordedBy: PersonName
        createdAt: DateTime!
    }

    "A student's vastuuohjaaja, latest login, absence limit and HOKS discussions."
    type StudentAdvising {
        studentId: ID!
        advisor: PersonName
        advisorAssignedAt: DateTime
        "After how many days without a login the advisor is told; 0 = not told."
        inactivityAlertDays: Int!
        lastLoginAt: DateTime
        "Newest first."
        hoksDiscussions: [HoksDiscussion!]!
        "When the next HOKS discussion is due: 180 days after the latest (or after the advisor was set)."
        hoksDueAt: DateTime
    }

    type StudentAdvisingResponse {
        success: Boolean!
        status: Int!
        message: String
        advising: StudentAdvising
    }

    "What a row of an etenemissuunnitelma is: a project, a näyttö or other work."
    enum StudyScheduleRowKind {
        PROJECT
        DEMO
        OTHER
    }

    "A row of an etenemissuunnitelma, in order."
    type StudyScheduleRow {
        key: String!
        kind: StudyScheduleRowKind!
        "The project of a PROJECT row; null when it has been removed."
        projectId: ID
        "The tutkinnon osa the row belongs to, e.g. a näyttö's."
        unitId: ID
        "Short theme or unit code, e.g. OHJ2."
        theme: String!
        label: String!
        "Duration in school days."
        days: Int!
        note: String!
    }

    "The student's own break in an etenemissuunnitelma, e.g. an internship; the school's holidays are SchoolHoliday."
    type StudyScheduleBreak {
        key: String!
        label: String!
        "YYYY-MM-DD"
        start: String!
        "YYYY-MM-DD, included."
        end: String!
    }

    "A student's etenemissuunnitelma; the dates are computed from the start, the rows and the breaks."
    type StudySchedule {
        studentId: ID!
        title: String!
        "The first school day, YYYY-MM-DD."
        startDate: String!
        "When the student's studies began (for the opiskelutodistus), YYYY-MM-DD."
        studiesStartDate: String
        rows: [StudyScheduleRow!]!
        "The student's own breaks; the school's holidays (schoolHolidays) apply too."
        breaks: [StudyScheduleBreak!]!
        notes: String!
        createdAt: DateTime!
        updatedAt: DateTime!
        updatedBy: PersonName
    }

    type StudyScheduleResponse {
        success: Boolean!
        status: Int!
        message: String
        "Null when no plan has been saved."
        schedule: StudySchedule
    }

    input StudyScheduleRowInput {
        key: String!
        kind: StudyScheduleRowKind!
        projectId: ID
        unitId: ID
        theme: String
        label: String!
        days: Int!
        note: String
    }

    input StudyScheduleBreakInput {
        key: String!
        label: String!
        start: String!
        end: String!
    }

    "A holiday or another day without teaching of the school, set by admins; no work is planned on it."
    type SchoolHoliday {
        id: ID!
        label: String!
        "YYYY-MM-DD"
        start: String!
        "YYYY-MM-DD, included."
        end: String!
        updatedAt: DateTime!
        updatedBy: PersonName
    }

    type SchoolHolidaysResponse {
        success: Boolean!
        status: Int!
        message: String
        "All, in order."
        holidays: [SchoolHoliday!]
    }

    "A student's project at work, to fix or waiting for review, for the teachers' list."
    type ProjectWork {
        studentId: ID!
        firstName: String
        lastName: String
        groupId: ID
        groupName: String
        projectId: ID!
        projectName: String
        projectType: ProjectType
        "School days."
        duration: Int
        status: String!
        startDate: DateTime
        deadlineDate: DateTime
        returnedAt: DateTime
        "A group work's team."
        team: ProjectWorkTeam
    }

    type ProjectWorkTeam {
        id: ID!
        members: [ProjectWorkTeamMember!]!
    }

    type ProjectWorkTeamMember {
        studentId: ID!
        firstName: String
        lastName: String
    }

    "An external service (e.g. the TVP-simulaattori) opened from OSSI's menu with a launch token."
    type ExternalService {
        id: ID!
        "The token's audience (aud) and the /launch/<slug> address."
        slug: String!
        name: String!
        description: String
        "Admins only: the address with {token} for the launch token."
        launchUrl: String
        forStudents: Boolean
        forStaff: Boolean
        icon: String!
        enabled: Boolean
        updatedAt: DateTime
        updatedBy: ExternalServiceUpdater
    }

    type ExternalServiceUpdater {
        id: ID!
        firstName: String
        lastName: String
    }

    input ExternalServiceInput {
        slug: String!
        name: String!
        description: String
        launchUrl: String!
        forStudents: Boolean!
        forStaff: Boolean!
        icon: String!
        enabled: Boolean!
    }

    type ExternalServicesResponse {
        success: Boolean!
        status: Int!
        message: String
        services: [ExternalService!]
    }

    type ExternalServiceResponse {
        success: Boolean!
        status: Int!
        message: String
        service: ExternalService
    }

    "What a service needs for checking OSSI's launch tokens."
    type ExternalServiceSetup {
        issuer: String!
        algorithm: String!
        jwksUrl: String!
        ossiUrl: String!
        publicKeyPem: String!
        "The public key as one line of JSON (JWK)."
        publicJwk: String!
    }

    type ExternalServiceSetupResponse {
        success: Boolean!
        status: Int!
        message: String
        setup: ExternalServiceSetup
    }

    "The service's address with a one-minute, single-use launch token."
    type ExternalServiceLaunchResponse {
        success: Boolean!
        status: Int!
        message: String
        url: String
    }

    "Palaute: feedback or a bug report from a user. An admin makes a GitHub issue of it, without the sender."
    type Feedback {
        id: ID!
        "BUG, IDEA or OTHER"
        kind: String!
        title: String!
        description: String!
        "The page the user was on."
        pagePath: String
        userAgent: String
        "NEW, ISSUE_CREATED or CLOSED"
        status: String!
        issueNumber: Int
        issueUrl: String
        handledAt: DateTime
        createdAt: DateTime!
        "Only for admins."
        sender: FeedbackUser
        "Only for admins."
        handledBy: FeedbackUser
    }

    type FeedbackUser {
        id: ID!
        firstName: String!
        lastName: String!
        "STUDENT or TEACHER"
        scope: String
    }

    input FeedbackInput {
        kind: String!
        title: String!
        description: String!
        pagePath: String
        userAgent: String
    }

    type FeedbackListResponse {
        success: Boolean!
        status: Int!
        message: String
        feedback: [Feedback!]
        "owner/name of the repository the issues go to."
        repo: String
        "Issues are made by OSSI (GITHUB_FEEDBACK_TOKEN); otherwise the admin makes them in GitHub."
        githubConfigured: Boolean
    }

    type FeedbackResponse {
        success: Boolean!
        status: Int!
        message: String
        feedback: Feedback
    }

    "A mallioppilas: a sample student whose view staff open to show OSSI. Nobody logs in as one."
    type SampleStudent {
        id: ID!
        firstName: String!
        lastName: String!
        titleName: String
        groupName: String
        unitCount: Int!
        projectCount: Int!
        returnedCount: Int!
        acceptedCount: Int!
    }

    type SampleStudentsResponse {
        success: Boolean!
        status: Int!
        message: String
        students: [SampleStudent!]
    }

    "A session in a mallioppilas's view: its student token, for a browser tab of its own."
    type SampleStudentSessionResponse {
        success: Boolean!
        status: Int!
        message: String
        token: String
        email: String
        firstName: String
        lastName: String
    }

    type SampleStudentResetResponse {
        success: Boolean!
        status: Int!
        message: String
    }

    type ProjectWorkResponse {
        success: Boolean!
        status: Int!
        message: String
        work: [ProjectWork!]
    }

    "A student's näyttö (project of type DEMO) for the teachers' list."
    type Demo {
        studentId: ID!
        firstName: String
        lastName: String
        groupName: String
        "The student's vastuuohjaaja."
        advisor: PersonName
        projectId: ID!
        projectName: String
        "School days."
        duration: Int
        units: [DemoUnit!]!
        status: String!
        startDate: DateTime
        "YYYY-MM-DD."
        deadline: String
        returnedAt: DateTime
        reviewedAt: DateTime
    }

    type DemoUnit {
        id: ID!
        name: String
    }

    type DemosResponse {
        success: Boolean!
        status: Int!
        message: String
        demos: [Demo!]
    }

    type DemoResponse {
        success: Boolean!
        status: Int!
        message: String
        demo: Demo
    }

    input SchoolHolidayInput {
        label: String!
        start: String!
        end: String!
    }

    input StudyScheduleInput {
        title: String!
        startDate: String!
        studiesStartDate: String
        rows: [StudyScheduleRowInput!]!
        breaks: [StudyScheduleBreakInput!]!
        notes: String
    }

    "Who an instruction (ohje) is for."
    enum InstructionAudience {
        ALL
        STAFF
    }

    "Ohjeet: a general instruction, e.g. how to connect to the VPN. The content is HTML."
    type Instruction {
        id: ID!
        title: String!
        "Groups the instructions; null = no category."
        category: String
        content: String!
        audience: InstructionAudience!
        createdAt: DateTime!
        updatedAt: DateTime!
        "Who saved it last."
        updatedBy: PersonName
    }

    input InstructionInput {
        title: String!
        category: String
        content: String!
        audience: InstructionAudience
    }

    type InstructionsResponse {
        success: Boolean!
        status: Int!
        message: String
        instructions: [Instruction!]
    }

    type InstructionResponse {
        success: Boolean!
        status: Int!
        message: String
        instruction: Instruction
    }

    "A student whose vastuuohjaaja the teacher is."
    type Advisee {
        studentId: ID!
        firstName: String!
        lastName: String!
        groupName: String
        lastLoginAt: DateTime
        inactivityAlertDays: Int!
        "Not logged in for the absence limit."
        inactive: Boolean!
        "YYYY-MM-DD"
        lastHoksDiscussion: String
        hoksDueAt: DateTime
        hoksOverdue: Boolean!
    }

    type AdviseesResponse {
        success: Boolean!
        status: Int!
        message: String
        advisees: [Advisee!]
    }

    type MarkProjectsDoneResponse {
        success: Boolean!
        status: Int!
        message: String
        "The projects marked done now."
        marked: Int
        "The projects accepted already: left as they were."
        alreadyDone: Int
        "The osaamiset acknowledged with them."
        acknowledged: Int
    }

    type GroupAdvisorResponse {
        success: Boolean!
        status: Int!
        message: String
        "How many of the group's students got the advisor (the others had them already)."
        changed: Int
        students: Int
    }

    # --- End of Responses


    # --- Inputs ---

    input CreateProjectInput {
        type: ProjectType
        groupMin: Int
        groupMax: Int
        name: String!
        description: String!
        materials: String!
        duration: Int!
        includedInParts: [ID!]!
        competenceRequirements: [ID!]!
        tags: [ID!]!
        isActive: Boolean!
    }

    input UpdateProjectInput {
        type: ProjectType
        groupMin: Int
        groupMax: Int
        name: String
        description: String
        materials: String
        duration: Int
        includedInParts: [ID!]
        competenceRequirements: [ID!]
        tags: [ID!]
        isActive: Boolean
        notifyStudents: Boolean
    }

    input CreatePartInput {
        name: String!
        description: String!
        materials: String!
        projectsInOrder: [ID!]
        parentQualificationUnit: ID!
    }

    input StudentSetupInput {
        "Deprecated: only the qualification of this peruste is used; the student always gets the peruste in force."
        qualificationId: ID
        "Koulutuskoodi, e.g. 341102. Defaults to the server's default qualification."
        qualificationCode: String
        qualificationCompletion: QualificationCompletion!
    }

    input AssignProject {
        student: ID!
        project: ID!
    }
    # update WIP
    input UpdateStudentProjectInput {
        projectStatus: ProjectStatus
        startDate: DateTime
        deadlineDate: DateTime
        projectPlan: String
        projectReport: String
        teacherComment: String
    }

    input StudentWorktimeInput {
        startDate: DateTime!
        endDate: DateTime!
        description: String
    }

    input InternshipInput {
        startDate: DateTime
        endDate: DateTime
        info: String
        jobSupervisorId: ID
        studentId: ID!
        teacherId: ID
        workplaceId: ID!
        qualificationUnitId: ID
    }

    input JobSupervisorInput {
        firstName: String!
        lastName: String!
        email: String!
        phoneNumber: String
    }

    # --- End of Inputs ---



    # --- Query & Mutation ---

    type Query {
        "A user's profile, when the user may see it."
        profile(userId: ID!): UserProfileResponse! @authenticated
        "The teachers' profiles; for a student their group's teachers first."
        teacherProfiles: UserProfilesResponse! @authenticated
        "A student's vastuuohjaaja and HOKS discussions, for staff."
        studentAdvising(studentId: ID!): StudentAdvisingResponse! @authenticatedAsTeacher
        "A student's etenemissuunnitelma, for staff and the student themself."
        studySchedule(studentId: ID!): StudyScheduleResponse! @authenticated
        "The school's holidays, for computing the etenemissuunnitelmat."
        schoolHolidays: SchoolHolidaysResponse! @authenticated
        "Näytöt at work; done also those accepted in the last 90 days."
        demos(done: Boolean): DemosResponse! @authenticatedAsTeacher
        "The projects the students are doing; only a group's students or one project when given."
        projectWork(groupId: ID, projectId: ID): ProjectWorkResponse! @authenticatedAsTeacher
        "The user's menu: the enabled external services for their role."
        externalServices: ExternalServicesResponse! @authenticated
        "Admins: every external service."
        allExternalServices: ExternalServicesResponse! @authenticatedAsTeacher
        "Admins: what a service needs for checking OSSI's launch tokens."
        externalServiceSetup: ExternalServiceSetupResponse! @authenticatedAsTeacher
        "Staff: the mallioppilaat."
        sampleStudents: SampleStudentsResponse! @authenticatedAsTeacher
        "Palaute: the user's own feedback."
        myFeedback: FeedbackListResponse! @authenticated
        "Palaute: all feedback, for admins."
        feedback: FeedbackListResponse! @authenticatedAsTeacher
        "The students whose vastuuohjaaja the teacher is."
        myAdvisees: AdviseesResponse! @authenticatedAsTeacher
        "Ohjeet the user may see: students those for all; by category and title."
        instructions: InstructionsResponse! @authenticated
        instruction(id: ID!): InstructionResponse! @authenticated
        "The logged-in job supervisor's session; fails when it has ended or been revoked."
        jobSupervisorSession: JobSupervisorSessionResponse! @authenticatedAsJobSupervisor
        me: MeResponse! @authenticated
        amISetUp: AmISetUpResponse! @authenticated
        students: StudentsResponse! @authenticatedAsTeacher
        student(id: ID!): StudentResponse! @authenticatedAsTeacher
        titles: TitlesResponse! @authenticated
        "Perusteet imported from ePerusteet (every version of every qualification)."
        qualifications: [Qualification!]! @authenticated
        "One peruste, or null."
        qualification(id: ID!): Qualification @authenticated
        "One qualification unit with the perusteet it belongs to, or null."
        qualificationUnit(id: ID!): QualificationUnit @authenticated
        "Teacher: vocational perusteet in ePerusteet, for taking units from other qualifications."
        ePerusteetQualifications: [EPerusteetQualification!]! @authenticatedAsTeacher
        "Teacher: units of a peruste in ePerusteet with their osaamiset."
        ePerusteetUnits(perusteId: ID!): [EPerusteetUnit!]! @authenticatedAsTeacher
        "Teacher: is the import from the old OSSI in use (transition period)."
        legacyOssiEnabled: Boolean! @authenticatedAsTeacher
        "Admin: teachers with their roles. archived: true for the rejected."
        staff(role: TeacherRole, archived: Boolean): StaffResponse! @authenticatedAsTeacher
        "A student's acknowledged osaamiset and units; unitId limits to one unit."
        studentCompetences(studentId: ID!, unitId: ID): StudentCompetencesResponse! @authenticated
        "A quick test's questions (issue #82); a teacher also sees the right answers."
        quiz(projectId: ID!): QuizResponse! @authenticated
        "A student's attempts at a quick test; a student's own without studentId."
        quizAttempts(projectId: ID!, studentId: ID): QuizAttemptsResponse! @authenticated
        "Whether a test is open to a student (#83)."
        testAccess(projectId: ID!, studentId: ID!): TestAccessResponse! @authenticatedAsTeacher
        "The students and groups a test is opened to (#83)."
        testUnlocks(projectId: ID!): TestUnlocksResponse! @authenticatedAsTeacher
        "A group work's teams (#84): a student sees the ones to join and their own."
        projectTeams(projectId: ID!): ProjectTeamsResponse! @authenticated
        "An external task's results from other systems and its key's hint (#85)."
        externalResults(projectId: ID!): ExternalResultsResponse! @authenticatedAsTeacher
        "The activity log, newest first (#93): an admin sees all of it, a teacher a student's log, a student their own. action: one or several separated by commas."
        activityLog(studentId: ID, action: String, projectId: ID, partId: ID, from: DateTime, to: DateTime, page: Int, pageSize: Int): ActivityLogResponse! @authenticated
        "All group works' teams for teachers, the ones waiting for team mates first (#84)."
        groupWorkTeams: GroupWorkTeamsResponse! @authenticatedAsTeacher
        "Teacher: returned projects of the teacher's students (groups, projects taught, followed tags), oldest first."
        projectsToReview: ProjectsToReviewResponse! @authenticatedAsTeacher
        "A student's worktime entries: in a period, of one project, only general study time (general: true; neither a project nor an internship), or the workdays of an internship diary (internshipId)."
        worktimeEntries(studentId: ID!, from: DateTime, to: DateTime, projectId: ID, general: Boolean, internshipId: ID): WorktimeEntriesResponse! @authenticated
        "The job supervisor's students' internships, going on or ended at most 14 days ago."
        supervisorInternships: SupervisorInternshipsResponse! @authenticatedAsJobSupervisor
        "One of them with its workdays and comments."
        supervisorInternship(id: ID!): SupervisorInternshipResponse! @authenticatedAsJobSupervisor
        "The osaamiset of the internship's unit: which the student has gained, and the job supervisor's observations."
        supervisorInternshipCompetences(id: ID!): SupervisorCompetencesResponse! @authenticatedAsJobSupervisor
        "The same for a teacher or the student: the osaamiset of the internship's unit, what the student has gained and the job supervisor's observations."
        internshipCompetences(id: ID!): SupervisorCompetencesResponse! @authenticated
        "A student's open projects without worktime for the student's number of weekdays."
        worktimeReminders(studentId: ID!): WorktimeRemindersResponse! @authenticated
        "Teacher: old OSSI theme days for an OSSI 2 unit. fresh: fetch from the old OSSI now."
        legacyThemeDays(unitId: ID!, fresh: Boolean): LegacyThemeDaysResponse! @authenticatedAsTeacher
        "Teacher: old OSSI projects for an OSSI 2 theme. fresh: fetch from the old OSSI now."
        legacyProjects(partId: ID!, fresh: Boolean): LegacyProjectsResponse! @authenticatedAsTeacher
        units: UnitsResponse! @authenticated
        parts: PartsResponse! @authenticated
        part(id: ID!): PartResponse! @authenticated
        projects: ProjectsResponse! @authenticated
        project(id: ID!): ProjectResponse! @authenticated
        projectTags: ProjectTagsResponse! @authenticated
        assignedTags(teacherId: ID!): AssignedTagsResponse! @authenticatedAsTeacher
        assignedProjects(id: ID!): AssignedProjectsResponse @authenticated
        assignedStudentProjects(studentId: ID!): AssignedProjectsResponse @authenticatedAsTeacher
        # assignedProject(projectId:ID):AssignedProject @ authenticated
        notifications: NotificationsResponse! @authenticated
        notification(id: ID!): NotificationResponse! @authenticated
        unreadNotificationCount: UnreadNotificationCountResponse! @authenticated 
        conversations: [Conversation!]! @authenticated
        conversation(id: ID!): Conversation @authenticated
        messages(conversationId: ID!): [Message!]! @authenticated
        searchUsers(query: String!): [User!]! @authenticated
        workplaces: WorkplacesResponse! @authenticatedAsTeacher
        workplace(id: ID!): WorkplaceResponse! @authenticatedAsTeacher
        internships(studentId: ID!): InternshipsResponse! @authenticatedAsTeacher
        "All internships: who is where, supervised by whom, and how the work diary goes."
        allInternships: AllInternshipsResponse! @authenticatedAsTeacher
        "The logged-in student's own internships."
        myInternships: InternshipsResponse! @authenticatedAsStudent
        jobSupervisors: JobSupervisorsResponse! @authenticatedAsTeacher
        jobSupervisorsByWorkplace(workplaceId: ID!): JobSupervisorsWithWorkplaceResponse! @authenticatedAsTeacher
        jobSupervisor(jobSupervisorId: ID!): JobSupervisorResponse! @authenticatedAsTeacher
        assignedTeachingProjects(teacherId: ID!): AssignedTeachingProjectsResponse! @authenticatedAsTeacher
        assignedStudentGroups(teacherId: ID!): AssignedStudentGroupsResponse! @authenticatedAsTeacher
        "Teacher: all student groups, by name."
        studentGroups: StudentGroupsResponse! @authenticatedAsTeacher
        teachingQualificationUnits(teacherId: ID!): TeachingQualificationUnitsResponse! @authenticatedAsTeacher
        "The themes a teacher follows: their changes and the returns of their projects."
        followedParts(teacherId: ID!): FollowedPartsResponse! @authenticatedAsTeacher
    }

    type Mutation {
        "A launch link that signs the user in to an external service."
        launchExternalService(slug: String!): ExternalServiceLaunchResponse! @authenticated
        "Admins: add, change or remove an external service."
        addExternalService(service: ExternalServiceInput!): ExternalServiceResponse! @authenticatedAsTeacher
        updateExternalService(id: ID!, service: ExternalServiceInput!): ExternalServiceResponse! @authenticatedAsTeacher
        removeExternalService(id: ID!): ExternalServiceResponse! @authenticatedAsTeacher
        "Staff: a session in a mallioppilas's student view."
        openSampleStudent(id: ID!): SampleStudentSessionResponse! @authenticatedAsTeacher
        "Admins: a mallioppilas back to its initial state."
        resetSampleStudent(id: ID!): SampleStudentResetResponse! @authenticatedAsTeacher
        "Palaute: any user sends feedback or a bug report."
        sendFeedback(feedback: FeedbackInput!): FeedbackResponse! @authenticated
        "Palaute, admins: make a GitHub issue of the feedback with this title and text."
        createFeedbackIssue(id: ID!, title: String!, body: String!): FeedbackResponse! @authenticatedAsTeacher
        "Palaute, admins: handled, with the address of an issue made in GitHub or without."
        closeFeedback(id: ID!, issueUrl: String): FeedbackResponse! @authenticatedAsTeacher
        "Palaute, admins: back to new."
        reopenFeedback(id: ID!): FeedbackResponse! @authenticatedAsTeacher
        "The user's own profile: the fields given are saved."
        updateProfile(profile: UserProfileInput!): UserProfileResponse! @authenticated
        "Sets a student's vastuuohjaaja (an approved staff member); null removes."
        setStudentAdvisor(studentId: ID!, advisorId: ID): StudentAdvisingResponse! @authenticatedAsTeacher
        "Sets the vastuuohjaaja of every student of a group."
        setGroupAdvisor(groupId: ID!, advisorId: ID): GroupAdvisorResponse! @authenticatedAsTeacher
        "After how many days without a login the advisor is told; 0 = not told."
        setInactivityAlertDays(studentId: ID!, days: Int!): StudentAdvisingResponse! @authenticatedAsTeacher
        "Records a HOKS discussion held on the day (YYYY-MM-DD)."
        addHoksDiscussion(studentId: ID!, date: String!): StudentAdvisingResponse! @authenticatedAsTeacher
        removeHoksDiscussion(studentId: ID!, discussionId: ID!): StudentAdvisingResponse! @authenticatedAsTeacher
        "Saves a student's etenemissuunnitelma, replacing the one saved before."
        saveStudySchedule(studentId: ID!, schedule: StudyScheduleInput!): StudyScheduleResponse! @authenticatedAsTeacher
        removeStudySchedule(studentId: ID!): StudyScheduleResponse! @authenticatedAsTeacher
        "Logs that the teacher made an opiskelutodistus for the student (the PDF is made in the browser)."
        logStudyCertificate(studentId: ID!): GenericResponse! @authenticatedAsTeacher
        "Admins: adds one or more of the school's holidays."
        addSchoolHolidays(holidays: [SchoolHolidayInput!]!): SchoolHolidaysResponse! @authenticatedAsTeacher
        updateSchoolHoliday(id: ID!, holiday: SchoolHolidayInput!): SchoolHolidaysResponse! @authenticatedAsTeacher
        removeSchoolHoliday(id: ID!): SchoolHolidaysResponse! @authenticatedAsTeacher
        "deadline YYYY-MM-DD, or null to clear it."
        setDemoDeadline(studentId: ID!, projectId: ID!, deadline: String): DemoResponse! @authenticatedAsTeacher
        "Ohjeet are written by admins and teachers."
        createInstruction(instruction: InstructionInput!): InstructionResponse! @authenticatedAsTeacher
        updateInstruction(id: ID!, instruction: InstructionInput!): InstructionResponse! @authenticatedAsTeacher
        deleteInstruction(id: ID!): InstructionResponse! @authenticatedAsTeacher
        "Teacher: mark projects the student has done before (e.g. in the old OSSI) done, without a return. The note is the teacher's comment (default: Tehty vanhassa OSSIssa.); the projects' osaamiset are acknowledged unless acknowledgeCompetences is false."
        markStudentProjectsDone(studentId: ID!, projectIds: [ID!]!, note: String, acknowledgeCompetences: Boolean): MarkProjectsDoneResponse! @authenticatedAsTeacher

        login(idToken: String!): LoginResponse!

        "Development only (NODE_ENV=development and DEV_LOGIN_ENABLED=true): log in with a made-up email without Microsoft."
        devLogin(email: String!, firstName: String, lastName: String, groupName: String): LoginResponse!

        # this mutation can only be done once by a student, while a student's profile has not been set up
        # assigns TVP for the student automatically, if FullCompletion is chosen
        # after performing this mutation a new token should be generated
        setUpStudent(studentId: ID!, studentSetupInput: StudentSetupInput!): SetUpStudentResponse! @authenticatedAsStudent

        "Teacher: set the tutkintonimike of a full-qualification student; its mandatory units replace the previous title's."
        setStudentQualificationTitle(studentId: ID!, qualificationTitleId: ID!): UpdateStudyPlanResponse! @authenticatedAsTeacher
        "Teacher: whole qualification or only some units; to the whole one its mandatory units are added, a partial one has no tutkintonimike."
        setStudentQualificationCompletion(studentId: ID!, qualificationCompletion: QualificationCompletion!): UpdateStudyPlanResponse! @authenticatedAsTeacher
        "Teacher: add a unit of the student's peruste to the student."
        assignQualificationUnitToStudent(studentId: ID!, qualificationUnitId: ID!): UpdateStudyPlanResponse! @authenticatedAsTeacher
        "Teacher: remove a unit from the student. Mandatory units of a full-qualification student cannot be removed."
        unassignQualificationUnitFromStudent(studentId: ID!, qualificationUnitId: ID!): UpdateStudyPlanResponse! @authenticatedAsTeacher

        "Sends a one-time login link (7 days) to a job supervisor with an internship going on."
        requestMagicLink(email: String!): MagicLinkRequestResponse! @authenticatedAsTeacher
        "Opens the link: starts a job supervisor session of at most 7 days."
        verifyMagicLink(id: ID!, token: String!): MagicLinkVerifyResponse!
        "A job supervisor asks for a login code by email. Always ok, so as not to tell which emails exist."
        requestJobSupervisorCode(email: String!): MagicLinkRequestResponse!
        "Logs in a job supervisor with the code: a new session of at most 7 days."
        verifyJobSupervisorCode(email: String!, code: String!): MagicLinkVerifyResponse!
        "Ends the job supervisor's sessions and removes the unused link and code."
        revokeJobSupervisorAccess(jobSupervisorId: ID!): RevokeJobSupervisorAccessResponse! @authenticatedAsTeacher

        createProject(project: CreateProjectInput!): CreateProjectResponse! @authenticatedAsTeacher
        updateProject(id: ID!, project: UpdateProjectInput!): UpdateProjectResponse! @authenticatedAsTeacher
        createPart(part: CreatePartInput!): CreatePartResponse! @authenticatedAsTeacher
        updatePart(id: ID!, part: CreatePartInput!): UpdatePartResponse! @authenticatedAsTeacher
        "Deletes themes and their links to projects. The projects are kept."
        deleteParts(ids: [ID!]!): DeletePartsResponse! @authenticatedAsTeacher
        "Teacher: check ePerusteet for new and changed perusteet now and import them."
        syncQualifications: SyncQualificationsResponse! @authenticatedAsTeacher
        "Teacher: take a unit out of use (hidden when choosing units) or back into use."
        setQualificationUnitActive(id: ID!, isActive: Boolean!): SetQualificationUnitActiveResponse! @authenticatedAsTeacher
        "Teacher: create a paikallisesti tarjottava tutkinnon osa with its ammattitaitovaatimukset."
        createLocalQualificationUnit(unit: LocalQualificationUnitInput!): LocalQualificationUnitResponse! @authenticatedAsTeacher
        "Teacher: update a local unit. Ammattitaitovaatimukset left out are deleted with their project links."
        updateLocalQualificationUnit(id: ID!, unit: LocalQualificationUnitInput!): LocalQualificationUnitResponse! @authenticatedAsTeacher
        "Teacher: delete a local unit that is not in use."
        deleteLocalQualificationUnit(id: ID!): LocalQualificationUnitResponse! @authenticatedAsTeacher
        "Teacher: add units of another qualification's peruste to OSSI perusteet."
        addUnitsFromOtherQualification(perusteId: ID!, unitIds: [ID!]!, qualificationIds: [ID!]!): AddUnitsFromOtherQualificationResponse! @authenticatedAsTeacher
        "Teacher: remove a unit added from another qualification from OSSI perusteet (not while in use)."
        removeUnitFromOtherQualification(id: ID!): LocalQualificationUnitResponse! @authenticatedAsTeacher
        "Teacher: import old OSSI theme days as themes of an OSSI 2 unit."
        importLegacyThemeDays(unitId: ID!, themeDayIds: [ID!]!): ImportLegacyThemeDaysResponse! @authenticatedAsTeacher
        "Teacher: import old OSSI projects into an OSSI 2 theme (existing projects with the same name are only linked)."
        importLegacyProjects(partId: ID!, projectIds: [ID!]!): ImportLegacyProjectsResponse! @authenticatedAsTeacher
        "Accepting acknowledges the project's osaamiset (#62): competenceIds of them, all when not given, none with []."
        changeProjectStatus(id: ID!, status: ProjectStatus!, studentId: ID!, teacherComment: String, competenceIds: [ID!]): ChangeProjectStatusResponse! @authenticatedAsTeacher
        updatePartOrder(unitId: ID!, partOrder: [ID!]!): GenericResponse! @authenticatedAsTeacher
        "The theme's projects in a new order: exactly the theme's projects. Admins only."
        updatePartProjectOrder(partId: ID!, projectOrder: [ID!]!): GenericResponse! @authenticatedAsTeacher
        createProjectTag(name: String!): CreateProjectTagResponse! @authenticatedAsTeacher
        createProjectTags(names: [String!]!): ProjectTagsResponse! @authenticatedAsTeacher
        assignProjectToStudent(studentId: ID! , projectId:ID! ): GenericResponse!  @authenticated
        updateStudentProject(studentId: ID! , projectId:ID!, update: UpdateStudentProjectInput!) : GenericResponse @authenticated
        unassignProjectFromStudent(studentId:ID! , projectId:ID!) : GenericResponse   @authenticated
        "For a project (projectId), a workday of an internship (internshipId; the description is HTML), or without either general study time."
        createWorktimeEntry(studentId:ID! , projectId:ID, internshipId: ID, entry: StudentWorktimeInput): WorktimeEntryResponse @authenticated
        "Teacher or counselor: acknowledge osaamiset for a student. RECOGNITION needs a description, WORKPLACE the student's internship."
        saveQuiz(projectId: ID!, passPercent: Int, questions: [QuizQuestionInput!]!): SaveQuizResponse! @authenticatedAsTeacher
        "Creates or replaces an external task's key (#85); the key is shown only in the answer."
        createExternalKey(projectId: ID!): ExternalKeyResponse! @authenticatedAsTeacher
        "Logs a view the user opened: PROJECT_VIEW with projectId, THEME_VIEW with partId (#93). A teacher may give the student whose project it is."
        logView(action: String!, projectId: ID, partId: ID, studentId: ID): LogViewResponse! @authenticated
        "A student forms a team of a group work; a teacher with studentIds, starting it at once (#84)."
        formProjectTeam(projectId: ID!, studentIds: [ID!]): ProjectTeamResponse! @authenticated
        joinProjectTeam(projectId: ID!, teamId: ID!): ProjectTeamResponse! @authenticatedAsStudent
        leaveProjectTeam(projectId: ID!, teamId: ID!): ProjectTeamResponse! @authenticatedAsStudent
        "A teacher moves a student to a team (#84)."
        moveTeamMember(projectId: ID!, teamId: ID!, studentId: ID!): ProjectTeamResponse! @authenticatedAsTeacher
        removeTeamMember(projectId: ID!, teamId: ID!, studentId: ID!): ProjectTeamResponse! @authenticatedAsTeacher
        "Opens a test to a student or a group (#83)."
        unlockTest(projectId: ID!, studentId: ID, groupId: ID): TestUnlockResponse! @authenticatedAsTeacher
        removeTestUnlock(projectId: ID!, unlockId: ID!): TestUnlockResponse! @authenticatedAsTeacher
        submitQuizAttempt(projectId: ID!, answers: [QuizAnswerInput!]!): QuizAttemptResponse! @authenticatedAsStudent
        acknowledgeCompetences(studentId: ID!, competenceIds: [ID!]!, method: CompetenceMethod!, description: String, internshipId: ID, projectId: ID): AcknowledgeResponse! @authenticatedAsTeacher
        "Teacher or counselor: remove an osaaminen's acknowledgement."
        removeCompetenceAcknowledgement(studentId: ID!, competenceId: ID!): GenericResponse! @authenticatedAsTeacher
        "Teacher or counselor: acknowledge a whole unit with its osaamiset, e.g. completed at another school."
        acknowledgeQualificationUnit(studentId: ID!, qualificationUnitId: ID!, method: CompetenceMethod!, description: String, internshipId: ID): AcknowledgeResponse! @authenticatedAsTeacher
        "Teacher or counselor: undo a whole unit's acknowledgement and the osaamiset acknowledged with it."
        removeQualificationUnitAcknowledgement(studentId: ID!, qualificationUnitId: ID!): GenericResponse! @authenticatedAsTeacher
        "Admin: convert the old OSSI's links in themes and projects to OSSI 2 links; dryRun only reports."
        convertLegacyLinks(dryRun: Boolean!): ConvertLegacyLinksResponse! @authenticatedAsTeacher
        "Admin: approve a waiting teacher or change a teacher's role."
        setTeacherRole(teacherId: ID!, role: TeacherRole!): StaffMemberResponse! @authenticatedAsTeacher
        "Admin: reject a teacher; they can no longer log in."
        archiveTeacher(teacherId: ID!): StaffMemberResponse! @authenticatedAsTeacher
        "Admin: undo a rejection; the teacher waits for approval again."
        restoreTeacher(teacherId: ID!): StaffMemberResponse! @authenticatedAsTeacher
        "Teacher: after how many weekdays without worktime the student is reminded; 0 or null = no reminder."
        setWorktimeReminderDays(studentId: ID!, days: Int): WorktimeReminderDaysResponse! @authenticatedAsTeacher
        "Changes the times and description of an entry; its project stays."
        updateWorktimeEntry(id: ID!, entry: StudentWorktimeInput!): WorktimeEntryResponse @authenticated
        deleteWorktimeEntry(id:ID!): WorktimeEntryResponse @authenticated
        "A job supervisor comments on a workday of the internship diary. The content is HTML."
        createDiaryComment(internshipId: ID!, entryId: ID!, content: String!): DiaryCommentResponse! @authenticatedAsJobSupervisor
        "A job supervisor changes their own comment."
        updateDiaryComment(id: ID!, content: String!): DiaryCommentResponse! @authenticatedAsJobSupervisor
        "A job supervisor removes their own comment."
        deleteDiaryComment(id: ID!): DiaryCommentResponse! @authenticatedAsJobSupervisor
        "A teacher comments on a workday of a student's internship diary (HTML); the student is notified."
        createTeacherDiaryComment(internshipId: ID!, entryId: ID!, content: String!): DiaryCommentResponse! @authenticatedAsTeacher
        "A teacher changes their own diary comment."
        updateTeacherDiaryComment(id: ID!, content: String!): DiaryCommentResponse! @authenticatedAsTeacher
        "A teacher removes their own diary comment."
        deleteTeacherDiaryComment(id: ID!): DiaryCommentResponse! @authenticatedAsTeacher
        "A job supervisor approves or rejects a workday, or undoes the decision with null. A rejection needs a comment (HTML), which the student is notified of."
        reviewWorkday(internshipId: ID!, entryId: ID!, status: WorkdayReviewStatus, comment: String): SupervisorWorkdayResponse! @authenticatedAsJobSupervisor
        "A job supervisor approves the workdays as the student wrote them: those of entryIds still unreviewed."
        approveWorkdays(internshipId: ID!, entryIds: [ID!]!): ApproveWorkdaysResponse! @authenticatedAsJobSupervisor
        "A job supervisor marks an osaaminen of the internship's unit shown at work and/or comments on it (HTML). Neither removes the observation."
        setCompetenceObservation(internshipId: ID!, competenceId: ID!, demonstrated: Boolean!, comment: String): CompetenceObservationResponse! @authenticatedAsJobSupervisor
        markNotificationAsRead(id: ID!): MarkNotificationAsReadResponse! @authenticated

        createConversation(participantIds: [ID!]!): Conversation! @authenticated
        sendMessage(conversationId: ID!, content: String!): Message! @authenticated
        markMessageAsRead(messageId: ID!): Message! @authenticated

        assignTeachingProject(userId: ID!, projectId: ID!): AssignTeachingProjectResponse @authenticatedAsTeacher
        unassignTeachingProject(userId: ID!, projectId: ID!): UnassignTeachingProjectResponse @authenticatedAsTeacher
        updateTeachingProjectAssigns(userId: ID!, assignProjectIds: [ID!]!, unassignProjectIds: [ID!]!): UpdateTeachingProjectAssignsResponse @authenticatedAsTeacher

        assignStudentGroups(userId: ID!, groupIds: [ID!]!): AssignStudentGroupsResponse @authenticatedAsTeacher
        unassignStudentGroups(userId: ID!, groupIds: [ID!]!): UnassignStudentGroupsResponse @authenticatedAsTeacher
        updateStudentGroupAssigns(userId: ID!, assignGroupIds: [ID!]!, unassignGroupIds: [ID!]!): UpdateStudentGroupAssignsResponse @authenticatedAsTeacher

        assignTags(userId: ID!, tagIds: [ID!]!): AssignTagsResponse @authenticatedAsTeacher
        unassignTags(userId: ID!, tagIds: [ID!]!): UnassignTagsResponse @authenticatedAsTeacher
        updateTagAssigns(userId: ID!, assignedTagIds: [ID!]!, unassignedTagIds: [ID!]!): UpdateTagAssignsResponse @authenticatedAsTeacher

        createWorkplace(name: String!): CreateWorkplaceResponse! @authenticatedAsTeacher
        editWorkplace(id: ID!, name: String!): EditWorkplaceResponse! @authenticatedAsTeacher
        deleteWorkplace(id: ID!): DeleteWorkplaceResponse! @authenticatedAsTeacher

        assignJobSupervisor(workplaceId: ID!, jobSupervisorId: ID!): AssignJobSupervisorResponse! @authenticatedAsTeacher
        unassignJobSupervisor(workplaceId: ID!, jobSupervisorId: ID!): UnassignJobSupervisorResponse! @authenticatedAsTeacher
        updateJobSupervisorAssigns(workplaceId: ID!, assignIds: [ID!]!, unassignIds: [ID!]!): UpdateJobSupervisorAssignsResponse! @authenticatedAsTeacher
        createJobSupervisor(jobSupervisor: JobSupervisorInput!): CreateJobSupervisorResponse! @authenticatedAsTeacher
        deleteJobSupervisor(id: ID!): deleteJobSupervisorResponse! @authenticatedAsTeacher
        editJobSupervisor(id: ID!, jobSupervisor: JobSupervisorInput!): EditJobSupervisorResponse @authenticatedAsTeacher

        createInternship(internship: InternshipInput): CreateInternshipResponse! @authenticatedAsTeacher
        deleteInternship(internshipId: ID!): DeleteInternshipResponse! @authenticatedAsTeacher
        editInternship(internshipId: ID!, internship: InternshipInput!): EditInternshipResponse! @authenticatedAsTeacher

        updateTeachingQualificationUnitAssigns(teacherId: ID!, assignQualificationUnitIds: [ID!]!, unassignQualificationUnitIds: [ID!]! ): UpdateTeachingQualificationUnitsResponse! @authenticatedAsTeacher
        "A teacher follows themes, or stops following them; only their own."
        updateFollowedPartAssigns(teacherId: ID!, assignPartIds: [ID!]!, unassignPartIds: [ID!]!): UpdateTeachingQualificationUnitsResponse! @authenticatedAsTeacher
    }

    # --- End of Query & Mutation ---

`
const typeDefs = newLocal

export default typeDefs
