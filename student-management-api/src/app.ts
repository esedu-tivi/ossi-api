import { QuizRouter } from "./handlers/quiz-router.js";
import { ExternalManageRouter, ExternalResultsRouter } from "./handlers/external-router.js";
import { TeamsOverviewRouter, TeamsRouter } from "./handlers/teams-router.js";
import express, { json } from 'express';
import { StudentRouter } from './handlers/student-router.js';
import { QualificationRouter } from './handlers/qualification-router.js';
import { PartsRouter } from "./handlers/parts-router.js";
import { ProjectsRouter } from "./handlers/projects-router.js";
import { UnitsRouter } from "./handlers/units-router.js";
import { LocalUnitsRouter } from "./handlers/local-units-router.js";
import { BorrowedUnitsRouter, EPerusteetRouter } from "./handlers/borrowed-units-router.js";
import { ProjectTagsRouter } from "./handlers/project-tags-router.js"
import { errorHandler } from './utils/middleware.js';
import { TeacherRouter } from './handlers/teacher-router.js';
import { TitlesRouter } from './handlers/titles-router.js';
import { WorkplaceRouter } from './handlers/workplace-router.js';
import { InternshipRouter } from './handlers/internship-router.js';
import { JobSupervisorRouter } from './handlers/job-supervisor-router.js';
import { LegacyOssiRouter } from './handlers/legacy-ossi-router.js';
import { WorktimeRouter } from './handlers/worktime-router.js';
import { ReviewRouter } from './handlers/review-router.js';
import { GroupsRouter } from './handlers/groups-router.js';
import { StaffRouter } from './handlers/staff-router.js';
import { CompetencesRouter } from './handlers/competences-router.js';
import { ActivityRouter } from './handlers/activity-router.js';
import { teacherRoleMiddleware } from './utils/teacher-roles.js';
import { jobSupervisorMiddleware } from './utils/job-supervisor-access.js';
import { SupervisorAccessRouter } from './handlers/supervisor-access-router.js';
import { ProfileRouter } from './handlers/profile-router.js';
import { ImageRouter } from './handlers/image-router.js';
import { AdvisingRouter } from './handlers/advising-router.js';
import { InstructionsRouter } from './handlers/instructions-router.js';
import { StudyScheduleRouter } from './handlers/study-schedule-router.js';
import { SchoolHolidaysRouter } from './handlers/school-holidays-router.js';
import { DemosRouter } from './handlers/demos-router.js';
import { ProjectWorkRouter } from './handlers/project-work-router.js';
import { ExternalServicesRouter } from './handlers/external-services-router.js';
import { SampleStudentsRouter } from './handlers/sample-students-router.js';
import { FeedbackRouter } from './handlers/feedback-router.js';

const app = express();

app.use(json());

// A teacher may do only what their role allows (issue #75).
app.use(teacherRoleMiddleware);

// A job supervisor reaches only /supervisor-access (harjoittelujakso).
app.use(jobSupervisorMiddleware);
app.use("/supervisor-access", SupervisorAccessRouter);

app.use("/students", StudentRouter);
app.use("/worktime", WorktimeRouter);
app.use("/review", ReviewRouter);
app.use("/groups", GroupsRouter);
app.use("/staff", StaffRouter);
app.use("/competences", CompetencesRouter);
app.use("/activity", ActivityRouter);
app.use("/teachers", TeacherRouter);
app.use("/profiles", ProfileRouter);
app.use("/images", ImageRouter);
app.use("/advising", AdvisingRouter);
app.use("/instructions", InstructionsRouter);
app.use("/study-schedules", StudyScheduleRouter);
app.use("/school-holidays", SchoolHolidaysRouter);
app.use("/demos", DemosRouter);
app.use("/project-work", ProjectWorkRouter);
app.use("/external-services", ExternalServicesRouter);
app.use("/sample-students", SampleStudentsRouter);
app.use("/feedback", FeedbackRouter);
app.use("/qualification/projects/tags", ProjectTagsRouter)
app.use("/qualification/projects", QuizRouter);
app.use("/qualification/projects", ExternalManageRouter);
app.use("/external", ExternalResultsRouter);
app.use("/qualification/projects", TeamsRouter);
app.use("/project-teams", TeamsOverviewRouter);
app.use("/qualification/projects", ProjectsRouter);
app.use("/qualification/parts", PartsRouter);
app.use("/qualification/units/local", LocalUnitsRouter);
app.use("/qualification/units/borrowed", BorrowedUnitsRouter);
app.use("/qualification/eperusteet", EPerusteetRouter);
app.use("/qualification/units", UnitsRouter);
app.use("/qualification/titles", TitlesRouter);
app.use("/qualification", QualificationRouter);
app.use("/workplace", WorkplaceRouter)
app.use("/internship", InternshipRouter)
app.use("/jobSupervisor", JobSupervisorRouter)
app.use("/legacy-ossi", LegacyOssiRouter)

app.use(errorHandler);

export default app;
