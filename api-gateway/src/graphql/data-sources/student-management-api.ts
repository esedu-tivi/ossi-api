import { type AugmentedRequest, RESTDataSource } from "@apollo/datasource-rest";

class StudentManagementAPI extends RESTDataSource {
    override baseURL = process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL;
    private token: string;

    constructor(options: { token: string; }) {
        super();
        this.token = options.token;
    }

    override willSendRequest(path: string, request: AugmentedRequest) {
        request.headers.authorization = this.token;
    }

    async getTitles() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/titles`,
        );
    }

    async getQualifications() {
        return await this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification`,
        );
    }

    async getQualification(id) {
        return await this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/${id}`,
        );
    }

    async getQualificationUnits(qualificationId) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/${qualificationId}/units`,
        );
    }

    async getQualificationTitles(qualificationId) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/${qualificationId}/titles`,
        );
    }

    async setStudentQualificationTitle(studentId, qualificationTitleId) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/qualification_title`,
            { body: { qualificationTitleId } }
        );
    }

    async setStudentQualificationCompletion(studentId, qualificationCompletion) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/qualification_completion`,
            { body: { qualificationCompletion } }
        );
    }

    async assignQualificationUnitToStudent(studentId, qualificationUnitId) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/assigned_qualification_units`,
            { body: { qualificationUnitId } }
        );
    }

    async unassignQualificationUnitFromStudent(studentId, qualificationUnitId) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/assigned_qualification_units/${qualificationUnitId}`,
        );
    }

    async getMandatoryUnitsForTitle(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/titles/${id}/mandatory_units`,
        );
    }
    async getStudents() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + '/students'
        );
    }
    async getStudent(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${id}`,
        );
    }

    async getTeacher(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${id}`,
        )
    }

    async setUpStudent(id, studentSetupData) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${id}/student_setup`,
            { body: studentSetupData }
        );
    }

    async getProjects() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/projects"
        );
    }

    async getProject(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${id}`
        );
    }

    async createProject(project) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/projects",
            { body: project }
        );
    }

    async updateProject(id, project) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${id}`,
            { body: project }
        );
    }

    async getProjectIncludedInQualificationUnitParts(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${id}/linked_qualification_unit_parts`
        );
    }

    async changeProjectStatus(id, args) {
        return this.patch(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${id}/change_status`, { body: args }
        )
    }

    async getParts() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/parts"
        );
    }

    async getPart(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/parts/${id}`
        );
    }

    async createPart(part) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/parts",
            { body: part }
        );
    }

    async syncQualifications() {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/sync`);
    }

    async getEPerusteetQualifications() {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/eperusteet`);
    }

    async getEPerusteetUnits(perusteId) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/eperusteet/${perusteId}/units`);
    }

    async addUnitsFromOtherQualification(perusteId, unitIds, qualificationIds) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/borrowed`, {
            body: { perusteId, unitIds, qualificationIds }
        });
    }

    async removeUnitFromOtherQualification(id) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/borrowed/${id}`);
    }

    async getLegacyOssiStatus() {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/status`);
    }

    async getLegacyThemeDays(unitId, fresh) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/theme-days`, {
            params: { unitId: String(unitId), ...(fresh ? { fresh: "1" } : {}) },
        });
    }

    async getLegacyProjects(partId, fresh) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/projects`, {
            params: { partId: String(partId), ...(fresh ? { fresh: "1" } : {}) },
        });
    }

    async importLegacyThemeDays(unitId, themeDayIds) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/theme-days`, {
            body: { unitId, themeDayIds },
        });
    }

    async importLegacyProjects(partId, projectIds) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/projects`, {
            body: { partId, projectIds },
        });
    }

    async getQualificationUnit(id) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/${id}`);
    }

    async createLocalQualificationUnit(unit) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/local`, { body: unit });
    }

    async updateLocalQualificationUnit(id, unit) {
        return this.put(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/local/${id}`, { body: unit });
    }

    async deleteLocalQualificationUnit(id) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/local/${id}`);
    }

    async setQualificationUnitActive(id, isActive) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/${id}/active`,
            { body: { isActive } }
        );
    }

    async deleteParts(ids) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/parts/delete`,
            { body: { ids } }
        );
    }

    async updatePart(id, part) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/parts/${id}`,
            { body: part }
        );
    }

    async updatePartProjectOrder(partId: string, projectOrder: string[]) {
        return this.put(this.baseURL + `/qualification/parts/${encodeURIComponent(partId)}/project_order`, { body: { projectOrder } });
    }

    async updatePartOrder(id, partOrder) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/${id}/part_order`,
            { body: partOrder }
        );
    }

    async getUnits() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/units",
        );
    }

    async getProjectTags() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/tags`
        );
    }

    async getAssignedTags(teacherId) {
        return this.get(
            this.baseURL + `/teachers/${teacherId}/assignedTags`
        )
    }

    async createProjectTag(tag) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + "/qualification/projects/tags",
            { body: tag }
        );
    }

    async createProjectTags(tags) {
        return this.post(
            this.baseURL + "/qualification/projects/tags/many",
            { body: tags }
        );
    }

    async getPartProjects(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/parts/${id}/projects`
        );
    }

    async getPartParentQualificationUnit(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/parts/${id}/parent_qualification_unit`
        );
    }

    async getQualificationUnitCompetenceRequirements(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/${id}/competence_requirements`
        );
    }

    async getQualificationUnitParts(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/units/${id}/parts`
        );
    }

    async getStudentStudyingQualification(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${id}/studying_qualification`
        );
    }

    async getStudentStudyingQualificationTitle(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${id}/studying_qualification_title`
        );
    }

    async getStudentAssignedQualificationUnits(id) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${id}/assigned_qualification_units`
        );
    }

    async getStudentAssignedProjects(studentId) {
        const response = await this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/assigned_projects`
        );
        return response.assignedProjects
    }

    async getStudentAssignedProjectsForTeacher(studentId) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/assigned_projects`
        );
    }

    async getStudentSingleAssignedProject(studentId, projectId) {
        const res = await this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/${studentId}/single_assigned_project/${projectId}`
        );

        return res
    }

    async assignProjectToStudent(args) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/assignProjectToStudent`, { body: args }
        );
    }

    async updateStudentProject(args) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/updateStudentProject`, { body: args }
        );
    }

    async unassignProjectFromStudent(args) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/unassignProjectFromStudent/`, { body: args }
        );
    }
    async createWorktimeEntry(args) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/createWorktimeEntry/`, { body: args }
        );
    }
    async updateWorktimeEntry(args) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/updateWorktimeEntry`, { body: args }
        );
    }
    async deleteWorktimeEntry(args) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/students/deleteWorktimeEntry/`, { body: args }
        );
    }

    async getWorktimeEntries(studentId, filters: { from?: Date, to?: Date, projectId?: string, general?: boolean, internshipId?: string }) {
        const params = new URLSearchParams();
        if (filters.from) params.set("from", new Date(filters.from).toISOString());
        if (filters.to) params.set("to", new Date(filters.to).toISOString());
        if (filters.projectId) params.set("projectId", String(filters.projectId));
        if (filters.general) params.set("general", "true");
        if (filters.internshipId) params.set("internshipId", String(filters.internshipId));
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/worktime/students/${studentId}/entries`, { params }
        );
    }

    async getProjectsToReview(teacherId) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/review/teachers/${teacherId}/projects`
        );
    }

    async getQuiz(projectId) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/quiz`);
    }

    async saveQuiz({ projectId, ...body }) {
        return this.put(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/quiz`, { body });
    }

    async submitQuizAttempt({ projectId, answers }) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/quiz/attempts`, { body: { answers } });
    }

    async getTestAccess(projectId, studentId?: string) {
        const params = new URLSearchParams();
        if (studentId) params.set("studentId", String(studentId));
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/test-access`, { params });
    }

    async getExternalResults(projectId) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/external-results`);
    }

    async getActivityLog(filters: Record<string, unknown>) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(filters)) {
            if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
        }
        const response = await this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/activity`, { params });
        // The details are free-form: they are passed on as a JSON string.
        return {
            ...response,
            entries: response.entries?.map(entry => ({ ...entry, details: entry.details == null ? null : JSON.stringify(entry.details) })),
        };
    }

    async logView(body) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/activity/views`, { body });
    }

    async createExternalKey(projectId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/external-key`, { body: {} });
    }

    async getGroupWorkTeams() {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/project-teams`);
    }

    async getProjectTeams(projectId) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams`);
    }

    async formProjectTeam(projectId, studentIds?: string[]) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams`, { body: studentIds ? { studentIds } : {} });
    }

    async joinProjectTeam(projectId, teamId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams/${teamId}/join`, { body: {} });
    }

    async leaveProjectTeam(projectId, teamId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams/${teamId}/leave`, { body: {} });
    }

    async moveTeamMember(projectId, teamId, studentId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams/${teamId}/members`, { body: { studentId } });
    }

    async removeTeamMember(projectId, teamId, studentId) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/teams/${teamId}/members/${studentId}`);
    }

    async getTestUnlocks(projectId) {
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/unlocks`);
    }

    async unlockTest({ projectId, studentId, groupId }) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/unlocks`, { body: { studentId, groupId } });
    }

    async removeTestUnlock(projectId, unlockId) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/unlocks/${unlockId}`);
    }

    async getQuizAttempts(projectId, studentId?: string) {
        const params = new URLSearchParams();
        if (studentId) params.set("studentId", String(studentId));
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/qualification/projects/${projectId}/quiz/attempts`, { params });
    }

    async getStudentCompetences(studentId, unitId?: string) {
        const params = new URLSearchParams();
        if (unitId) params.set("unitId", String(unitId));
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/competences/students/${studentId}`, { params });
    }

    async acknowledgeCompetences({ studentId, ...body }) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/competences/students/${studentId}`, { body });
    }

    async removeCompetenceAcknowledgement(studentId, competenceId) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/competences/students/${studentId}/${competenceId}`);
    }

    async acknowledgeQualificationUnit({ studentId, qualificationUnitId, ...body }) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/competences/students/${studentId}/units/${qualificationUnitId}`, { body });
    }

    async removeQualificationUnitAcknowledgement(studentId, qualificationUnitId) {
        return this.delete(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/competences/students/${studentId}/units/${qualificationUnitId}`);
    }

    async convertLegacyLinks(dryRun: boolean) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/legacy-ossi/convert-links`, { body: { dryRun } });
    }

    async getStaff(filters: { role?: string, archived?: boolean }) {
        const params = new URLSearchParams();
        if (filters.role) params.set("role", filters.role);
        if (filters.archived) params.set("archived", "true");
        return this.get(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/staff`, { params });
    }

    async setTeacherRole(teacherId, role) {
        return this.put(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/staff/${teacherId}/role`, { body: { role } });
    }

    async archiveTeacher(teacherId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/staff/${teacherId}/archive`);
    }

    async restoreTeacher(teacherId) {
        return this.post(process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/staff/${teacherId}/restore`);
    }

    async getStudentGroups() {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/groups`
        );
    }

    async getWorktimeReminders(studentId) {
        return this.get(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/worktime/students/${studentId}/reminders`
        );
    }

    async setWorktimeReminderDays(studentId, days) {
        return this.put(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/worktime/students/${studentId}/reminder-days`, { body: { days } }
        );
    }

    async assignTeachingProject(args) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/assignTeachingProject`, { body: args }
        )
    }

    async unassignTeachingProject(args) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/unassignTeachingProject`, { body: args }
        )
    }

    async getAssignedTeachingProjects(teacherId) {
        return this.get(
            this.baseURL + `/teachers/${teacherId}/assignedTeachingProjects`
        )
    }

    async updateTeachingProjectAssigns(args) {
        return this.patch(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/updateTeachingProjectAssigns`, { body: args }
        )
    }

    async getAssignedStudentGroups(teacherId) {
        return this.get(
            this.baseURL + `/teachers/${teacherId}/assignedStudentGroups`
        )
    }

    async assignStudentGroups(args) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/assignStudentGroups`, { body: args }
        )
    }

    async unassignStudentGroups(args) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/unassignStudentGroups`, { body: args }
        )
    }

    async updateStudentGroupAssigns(args) {
        return this.patch(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/updateStudentGroupAssigns`, { body: args }
        )
    }

    async assignTags(args) {
        return this.post(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/assignTags`, { body: args }
        )
    }

    async unassignTags(args) {
        return this.delete(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/unassignTags`, { body: args }
        )
    }

    async updateTagAssigns(args) {
        return this.patch(
            process.env.INTERNAL_STUDENT_MANAGEMENT_API_URL + `/teachers/${args.userId}/updateTagAssigns`, { body: args }
        )
    }

    async getAllWorkplaces() {
        return this.get(
            this.baseURL + "/workplace"
        );
    }

    async getSingleWorkplace(id) {
        return this.get(
            this.baseURL + `/workplace/${id}`
        )
    }

    async createWorkplace(args) {
        return this.post(
            this.baseURL + "/workplace", { body: args }
        )
    }

    async createJobSupervisor(args) {
        return this.post(
            this.baseURL + "/jobSupervisor", { body: args }
        )
    }

    async editWorkplace(args) {
        return this.put(
            this.baseURL + `/workplace/${args.id}`, { body: args }
        )
    }

    async deleteWorkplace(args) {
        return this.delete(
            this.baseURL + `/workplace/${args.id}`
        )
    }

    async assignJobSupervisor(args) {
        return this.post(
            this.baseURL + `/workplace/${args.workplaceId}/assignJobSupervisor`, { body: args }
        )
    }

    async unassignJobSupervisor(args) {
        return this.delete(
            this.baseURL + `/workplace/${args.workplaceId}/unassignJobSupervisor`, { body: args }
        )
    }

    async getAllJobSupervisors() {
        return this.get(
            this.baseURL + "/jobSupervisor"
        )
    }

    async getJobSupervisorsByWorkplace(args) {
        return this.get(
            this.baseURL + `/workplace/${args.workplaceId}/jobSupervisors`
        )
    }

    async updateJobSupervisorAssigns(args) {
        return this.patch(
            this.baseURL + `/workplace/${args.workplaceId}/updateJobSupervisorAssigns`, { body: args }
        )
    }

    async deleteJobSupervisor(args) {
        return this.delete(
            this.baseURL + `/jobSupervisor/${args.id}`
        )
    }

    async editJobSupervisor(args) {
        return this.put(
            this.baseURL + `/jobSupervisor/${args.id}`, { body: args }
        )
    }

    /** The logged-in job supervisor's session (the token tells whose). */
    async getJobSupervisorSession() {
        return this.get(this.baseURL + `/supervisor-access/session`)
    }

    async getSupervisorInternships() {
        return this.get(this.baseURL + `/supervisor-access/internships`)
    }

    async getSupervisorInternship(id: string) {
        return this.get(this.baseURL + `/supervisor-access/internships/${encodeURIComponent(id)}`)
    }

    async createDiaryComment(internshipId: string, entryId: string, content: string) {
        return this.post(
            this.baseURL + `/supervisor-access/internships/${encodeURIComponent(internshipId)}/entries/${encodeURIComponent(entryId)}/comments`,
            { body: { content } }
        )
    }

    async updateDiaryComment(id: string, content: string) {
        return this.put(this.baseURL + `/supervisor-access/comments/${encodeURIComponent(id)}`, { body: { content } })
    }

    async deleteDiaryComment(id: string) {
        return this.delete(this.baseURL + `/supervisor-access/comments/${encodeURIComponent(id)}`)
    }

    async createTeacherDiaryComment(internshipId: string, entryId: string, content: string) {
        return this.post(
            this.baseURL + `/internship/${encodeURIComponent(internshipId)}/entries/${encodeURIComponent(entryId)}/comments`,
            { body: { content } }
        )
    }

    async updateTeacherDiaryComment(id: string, content: string) {
        return this.put(this.baseURL + `/internship/comments/${encodeURIComponent(id)}`, { body: { content } })
    }

    async deleteTeacherDiaryComment(id: string) {
        return this.delete(this.baseURL + `/internship/comments/${encodeURIComponent(id)}`)
    }

    async reviewWorkday(internshipId: string, entryId: string, status: string | null, comment?: string | null) {
        return this.put(
            this.baseURL + `/supervisor-access/internships/${encodeURIComponent(internshipId)}/entries/${encodeURIComponent(entryId)}/review`,
            { body: { status, comment: comment ?? null } }
        )
    }

    async getAllInternships() {
        return this.get(this.baseURL + `/internship`)
    }

    async getInternshipCompetences(id: string) {
        return this.get(this.baseURL + `/internship/${encodeURIComponent(id)}/competences`)
    }

    async getSupervisorInternshipCompetences(id: string) {
        return this.get(this.baseURL + `/supervisor-access/internships/${encodeURIComponent(id)}/competences`)
    }

    async setCompetenceObservation(internshipId: string, competenceId: string, demonstrated: boolean, comment: string | null) {
        return this.put(
            this.baseURL + `/supervisor-access/internships/${encodeURIComponent(internshipId)}/competences/${encodeURIComponent(competenceId)}`,
            { body: { demonstrated, comment } }
        )
    }

    async approveWorkdays(internshipId: string, entryIds: string[]) {
        return this.post(
            this.baseURL + `/supervisor-access/internships/${encodeURIComponent(internshipId)}/approve-all`,
            { body: { entryIds } }
        )
    }

    async getJobSupervisor(jobSupervisorId: string) {
        return this.get(
            this.baseURL + `/jobSupervisor/${jobSupervisorId}`
        )
    }

    async getAllStudentInternships(args) {
        return this.get(
            this.baseURL + `/internship/${args.studentId}`
        )
    }

    async createInternship(args) {
        return this.post(
            this.baseURL + `/internship/`, { body: args }
        )
    }

    async deleteInternship(args) {
        return this.delete(
            this.baseURL + `/internship/${args.internshipId}`
        )
    }

    async editInternship(args) {
        return this.put(
            this.baseURL + `/internship/${args.internshipId}`, { body: { internship: args.internship } }
        )
    }

    async getProfile(userId: string) {
        return this.get(this.baseURL + `/profiles/${encodeURIComponent(userId)}`)
    }

    async getTeacherProfiles() {
        return this.get(this.baseURL + `/profiles/teachers`)
    }

    async getStudentAdvising(studentId: string) {
        return this.get(this.baseURL + `/advising/students/${encodeURIComponent(studentId)}`)
    }

    async getMyAdvisees() {
        return this.get(this.baseURL + `/advising/advisees`)
    }

    async markStudentProjectsDone(studentId: string, body: { projectIds: string[]; note?: string | null; acknowledgeCompetences?: boolean | null }) {
        return this.post(this.baseURL + `/students/${encodeURIComponent(studentId)}/completed-projects`, {
            body: { projectIds: body.projectIds, ...(body.note != null ? { note: body.note } : {}), ...(body.acknowledgeCompetences != null ? { acknowledgeCompetences: body.acknowledgeCompetences } : {}) },
        })
    }

    async getCompetenceCompletedUnitIds(studentId: string | number) {
        const response = await this.get(this.baseURL + `/competences/students/${encodeURIComponent(String(studentId))}/completed-units`)
        return response?.success ? response.unitIds : null
    }

    async setStudentAdvisor(studentId: string, advisorId: string | null) {
        return this.put(this.baseURL + `/advising/students/${encodeURIComponent(studentId)}/advisor`, { body: { advisorId } })
    }

    async setGroupAdvisor(groupId: string, advisorId: string | null) {
        return this.put(this.baseURL + `/advising/groups/${encodeURIComponent(groupId)}/advisor`, { body: { advisorId } })
    }

    async setInactivityAlertDays(studentId: string, days: number) {
        return this.put(this.baseURL + `/advising/students/${encodeURIComponent(studentId)}/inactivity-days`, { body: { days } })
    }

    async addHoksDiscussion(studentId: string, date: string) {
        return this.post(this.baseURL + `/advising/students/${encodeURIComponent(studentId)}/hoks-discussions`, { body: { date } })
    }

    async removeHoksDiscussion(studentId: string, discussionId: string) {
        return this.delete(this.baseURL + `/advising/students/${encodeURIComponent(studentId)}/hoks-discussions/${encodeURIComponent(discussionId)}`)
    }

    async getStudySchedule(studentId: string) {
        return this.get(this.baseURL + `/study-schedules/students/${encodeURIComponent(studentId)}`)
    }

    async saveStudySchedule(studentId: string, schedule: object) {
        return this.put(this.baseURL + `/study-schedules/students/${encodeURIComponent(studentId)}`, { body: schedule })
    }

    async removeStudySchedule(studentId: string) {
        return this.delete(this.baseURL + `/study-schedules/students/${encodeURIComponent(studentId)}`)
    }

    async logStudyCertificate(studentId: string) {
        return this.post(this.baseURL + `/study-schedules/students/${encodeURIComponent(studentId)}/certificate`)
    }

    async getSchoolHolidays() {
        return this.get(this.baseURL + `/school-holidays`)
    }

    async addSchoolHolidays(holidays: object[]) {
        return this.post(this.baseURL + `/school-holidays`, { body: { holidays } })
    }

    async updateSchoolHoliday(id: string, holiday: object) {
        return this.put(this.baseURL + `/school-holidays/${encodeURIComponent(id)}`, { body: holiday })
    }

    async removeSchoolHoliday(id: string) {
        return this.delete(this.baseURL + `/school-holidays/${encodeURIComponent(id)}`)
    }

    async getProjectWork(groupId?: string | null, projectId?: string | null) {
        return this.get(this.baseURL + `/project-work`, { params: { ...(groupId ? { groupId } : {}), ...(projectId ? { projectId } : {}) } })
    }

    async getExternalServices() {
        return this.get(this.baseURL + `/external-services`)
    }

    async getAllExternalServices() {
        return this.get(this.baseURL + `/external-services/all`)
    }

    async getExternalServiceSetup() {
        return this.get(this.baseURL + `/external-services/setup`)
    }

    async launchExternalService(slug: string) {
        return this.post(this.baseURL + `/external-services/${encodeURIComponent(slug)}/launch`)
    }

    async addExternalService(service) {
        return this.post(this.baseURL + `/external-services`, { body: service })
    }

    async updateExternalService(id, service) {
        return this.put(this.baseURL + `/external-services/${encodeURIComponent(id)}`, { body: service })
    }

    async removeExternalService(id) {
        return this.delete(this.baseURL + `/external-services/${encodeURIComponent(id)}`)
    }

    async getSampleStudents() {
        return this.get(this.baseURL + `/sample-students`)
    }

    async openSampleStudent(id: string) {
        return this.post(this.baseURL + `/sample-students/${encodeURIComponent(id)}/open`)
    }

    async resetSampleStudent(id: string) {
        return this.post(this.baseURL + `/sample-students/${encodeURIComponent(id)}/reset`)
    }

    async getMyFeedback() {
        return this.get(this.baseURL + `/feedback/mine`)
    }

    async getFeedback() {
        return this.get(this.baseURL + `/feedback`)
    }

    async sendFeedback(feedback) {
        return this.post(this.baseURL + `/feedback`, { body: feedback })
    }

    async createFeedbackIssue(id: string, issue: { title: string, body: string }) {
        return this.post(this.baseURL + `/feedback/${encodeURIComponent(id)}/issue`, { body: issue })
    }

    async closeFeedback(id: string, issueUrl?: string | null) {
        return this.post(this.baseURL + `/feedback/${encodeURIComponent(id)}/close`, { body: { issueUrl } })
    }

    async reopenFeedback(id: string) {
        return this.post(this.baseURL + `/feedback/${encodeURIComponent(id)}/reopen`)
    }

    async getDemos(done?: boolean) {
        return this.get(this.baseURL + `/demos`, { params: done ? { done: "1" } : {} })
    }

    async setDemoDeadline(studentId: string, projectId: string, deadline: string | null) {
        return this.put(this.baseURL + `/demos/students/${encodeURIComponent(studentId)}/projects/${encodeURIComponent(projectId)}/deadline`, { body: { deadline } })
    }

    async getInstructions() {
        return this.get(this.baseURL + `/instructions`)
    }

    async getInstruction(id: string) {
        return this.get(this.baseURL + `/instructions/${encodeURIComponent(id)}`)
    }

    async createInstruction(instruction: Record<string, unknown>) {
        return this.post(this.baseURL + `/instructions`, { body: instruction })
    }

    async updateInstruction(id: string, instruction: Record<string, unknown>) {
        return this.put(this.baseURL + `/instructions/${encodeURIComponent(id)}`, { body: instruction })
    }

    async deleteInstruction(id: string) {
        return this.delete(this.baseURL + `/instructions/${encodeURIComponent(id)}`)
    }

    async updateProfile(userId: number, profile: Record<string, unknown>) {
        return this.put(this.baseURL + `/profiles/${userId}`, { body: profile })
    }

    async getTeachingQualificationUnits(teacherId) {
        return this.get(
            this.baseURL + `/teachers/${teacherId}/teachingQualificationUnits`
        )
    }

    async getFollowedParts(teacherId) {
        return this.get(this.baseURL + `/teachers/${teacherId}/followedParts`)
    }

    async updateFollowedParts(args: { teacherId: string, assignPartIds: string[], unassignPartIds: string[] }) {
        return this.patch(
            this.baseURL + `/teachers/${args.teacherId}/updateFollowedParts`,
            { body: { assignPartIds: args.assignPartIds, unassignPartIds: args.unassignPartIds } }
        )
    }

    async updateTeachingQualificationUnits(args) {
        return this.patch(
            this.baseURL +
            `/teachers/${args.teacherId}/updateTeachingQualificationUnits`,
            { body: { assignQualificationUnitIds: args.assignQualificationUnitIds, unassignQualificationUnitIds: args.unassignQualificationUnitIds } }
        )
    }
}

export { StudentManagementAPI };
