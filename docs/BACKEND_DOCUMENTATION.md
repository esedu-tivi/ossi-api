# Backend Documentation

This document describes OSSI backend service boundaries, runtime topology and API surface at a practical level.

## Architecture Overview

OSSI backend runs as a multi-service Docker Compose setup.

- `api-gateway` (Express + Apollo): main entry point for clients.
- `student-management-api` (Express REST + Prisma): business/domain data in PostgreSQL.
- `auth-api` (Express REST): login + magic-link related endpoints.
- `messaging-server` (Express + Apollo + MongoDB): messaging GraphQL API and Redis event consumers.
- `notification-server` (Express REST + MongoDB): notification reads and updates.
- `prisma-orm`: shared Prisma schema, migrations, generated Prisma client package.
- data stores: PostgreSQL, MongoDB, Redis.

### Service Communication

- External clients call `api-gateway` at `:3000/graphql`.
- `api-gateway` calls internal services using:
  - `INTERNAL_AUTH_API_URL`
  - `INTERNAL_STUDENT_MANAGEMENT_API_URL`
  - `INTERNAL_NOTIFICATION_SERVER_URL`
  - `INTERNAL_MESSAGING_SERVER_URL`
- Redis is used for pub/sub between messaging and notification-related flows.

## Runtime and Ports

### Exposed in default compose profile

- `3000` -> `api-gateway`
- `3001` -> `notification-server`
- `3002` -> `messaging-server`
- `5432` -> PostgreSQL
- `5433` -> pgAdmin
- `27017` -> MongoDB

### Development compose additions

- TS watch mode and source bind mounts for services
- Node inspect ports `9230` to `9234`
- Prisma Studio on `5555`

## API Surface

### 1) API Gateway (public)

Base URL: `http://localhost:3000/graphql`

- GraphQL endpoint exposed by `api-gateway/src/index.ts`.
- Schema and resolvers live under `api-gateway/src/graphql`.

### 2) Student Management API (internal REST)

Service root is internal container URL `http://student-management-api:3000`.

Registered route groups (`student-management-api/src/app.ts`):

- `/students`
- `/teachers`
- `/qualification`
- `/qualification/projects`
- `/qualification/projects/tags`
- `/qualification/parts`
- `/qualification/units`
- `/qualification/titles`
- `/workplace`
- `/internship`
- `/jobSupervisor`
- `/demos`
- `/project-work`
- `/external-services`
- `/sample-students`

Implementation files:

- students: `student-management-api/src/handlers/student-router.ts`
- teachers: `student-management-api/src/handlers/teacher-router.ts`
- qualifications/titles/units/parts/projects/tags:
  - `student-management-api/src/handlers/qualification-router.ts`
  - `student-management-api/src/handlers/titles-router.ts`
  - `student-management-api/src/handlers/units-router.ts`
  - `student-management-api/src/handlers/parts-router.ts`
  - `student-management-api/src/handlers/projects-router.ts`
  - `student-management-api/src/handlers/project-tags-router.ts`
- workplace + job supervisors:
  - `student-management-api/src/handlers/workplace-router.ts`
  - `student-management-api/src/handlers/job-supervisor-router.ts`
- internship: `student-management-api/src/handlers/internship-router.ts`

### 3) Auth API (internal REST)

Service root is internal container URL `http://auth-api:3000`.

- `GET /health`
- `GET /ready`
- `POST /login`
- `POST /auth/magic-link/request` (teacher): one-time link to a job supervisor, valid 7 days
- `POST /auth/magic-link/verify`: opens the link, starts a job supervisor session
- `POST /auth/magic-link/code/request`: a job supervisor asks for a six-digit code by email
- `POST /auth/magic-link/code/verify`: logs in with the code, starts a new session
- `POST /auth/magic-link/revoke` (teacher): ends the supervisor's sessions, removes the unused link and code

Implementation:

- `auth-api/src/routes/auth-router.ts`
- `auth-api/src/routes/magicLink-router.ts`
- `prisma-orm/job-supervisor-session.ts` (shared with student-management-api)

#### Job supervisor sessions (harjoittelujakso)

A job supervisor has no Microsoft account. A link from a teacher or a code by email
starts a session (`job_supervisor_sessions`) of 7 days, ending at the latest 14 days after
the supervisor's last internship. An internship without an end date is open. The code is
valid 15 minutes and 5 tries, and a new one is sent at most once a minute.

The JWT carries `sessionId`. The gateway lets a job supervisor reach only fields marked
`@authenticatedAsJobSupervisor`; student-management-api lets them reach only
`/supervisor-access` and checks there on every request that the session is still active
in the database. A revoked or ended session therefore gives no access even when its
token has not expired.

#### All internships

`allInternships` (`GET /internship`, staff only) lists every internship, newest first, with
the student and their group, the workplace, the job supervisor's contacts, the teacher, the
unit, the diary's workday and unreviewed counts and the latest workday. `status` is by the
day in Finland: `CURRENT` from the first to the last day, `UPCOMING` before it (also
without dates), `ENDED` after it.

#### Internship diary (työpäiväkirja)

A workday of the diary is a worktime entry (`student_worktime_tracker`) with
`internship_id`: start and end time, and the diary text as HTML in `description`. The
student writes it with `createWorktimeEntry(internshipId)`; it must be the student's own
internship and the day within the internship. `worktimeEntries(internshipId)` gives the
workdays with the job supervisor's comments (`internship_diary_comments`), and
`general: true` leaves out both project and internship entries.

The job supervisor reaches them through `/supervisor-access` (gateway:
`supervisorInternships`, `supervisorInternship`, `createDiaryComment`,
`updateDiaryComment`, `deleteDiaryComment`): only their own internships that are going on
or ended at most 14 days ago, and only their own comments. Opening an internship is
logged as `INTERNSHIP_VIEW`. A new comment (not a changed one) sends the student a
`DiaryCommentNotification` through the notification server: who commented and on which
workday, not the comment itself. Texts are stored as HTML and sanitized by the user interface
when shown.

A teacher (role ADMIN or TEACHER) comments on the workdays too, on the teacher's internship
page: `createTeacherDiaryComment`, `updateTeacherDiaryComment`, `deleteTeacherDiaryComment`
(`/internship/:id/entries/:entryId/comments`, `/internship/comments/:commentId`); each
writer changes and removes only their own comments. A comment's `author.role` tells who
wrote it (`JOB_SUPERVISOR` or `TEACHER`). The student's notification says "Opettaja …" for
a teacher's comment; its `supervisorName` is the commenter's name.

The job supervisor reviews the workdays (`review_status`, `reviewed_at`, `reviewed_by_id`;
empty = not reviewed yet). `reviewWorkday` approves or rejects one workday, or undoes the
decision with `status: null`; a rejection needs a reason, which is saved as a comment and
notified to the student like one. `approveWorkdays(entryIds)` approves the student's
workdays as written: those of `entryIds` (what the supervisor's page showed) still
unreviewed, so a workday written after the page was loaded, or a rejected one, is not
approved. An approved workday cannot be changed or removed by the student or the teacher;
changing a rejected one makes it unreviewed again. Reviews are logged as
`INTERNSHIP_WORKDAY_REVIEW`, and `supervisorInternships` gives `unreviewedCount`.

#### Osaamiset of the internship

`supervisorInternshipCompetences(id)` gives the job supervisor the osaamiset of the
internship's qualification unit in ePerusteet order, with the peruste (the student's, if the
unit is in it) for a link to ePerusteet. For each osaaminen: whether the student has gained
it (`acknowledgement`: only how, when and whether in this internship, not the grounds) and
this internship's observation. With `setCompetenceObservation` the supervisor marks an
osaaminen shown at work (`demonstrated`) and/or comments on it (HTML); with neither the
observation is removed (`internship_competence_observations`, one per internship and
osaaminen). An observation is not an acknowledgement: teachers see the observations in
`studentCompetences(...).observations` (the student too) and acknowledge the osaaminen
themselves (method `WORKPLACE`). Observations are logged as
`INTERNSHIP_COMPETENCE_OBSERVATION`, without the comment.
`internshipCompetences(id)` gives the same to a teacher or the student
(`/internship/:id/competences`, the id is the internship's), for the teacher's internship
page; a job supervisor cannot use it.

`worktimeReminders(studentId)` reminds of workdays not written as it does of open
projects without worktime, with the same setting (`worktimeReminderDays`, set by the
teacher; 0 or null = no reminders). `internships` lists the internships going on today
(Finnish time) whose latest workday is at least that many weekdays ago. Without workdays
the count starts from the first day of the internship; today is not counted.

#### What a teacher follows

A teacher follows groups, units, themes, projects and tags (the settings page; changed only
by the teacher themself, `/teachers/:id/...`). Themes are followed with `followedParts` and
`updateFollowedPartAssigns` (`/teachers/:id/followedParts`, `updateFollowedParts`; table
`_QualificationUnitPartToTeacher`), units with `teachingQualificationUnits` and
`updateTeachingQualificationUnitAssigns`. The returns of the followed groups' students and of
the projects of the followed units, themes, projects and tags are in the teacher's projects to
review, and the teacher is notified of them (`utils/teacher-scope.ts`).

The followers of a theme or its unit get a `CurriculumUpdateNotification` (`partId`,
`unitId`, `projectId`, `message`) when a theme is added to the unit, edited (details,
projects added, removed or reordered, moved to another unit) or removed, when a project of the
theme is added or edited (details, taken into or out of use, added to or removed from
themes), and the followers of a unit when its themes are reordered or it is taken into or out
of use (`utils/curriculum-notifications.ts`). The teacher who made the change is not
notified, and nothing is sent when nothing changed.

The order of a unit's themes is set with `POST /qualification/units/:id/part_order`
(gateway `updatePartOrder`), and the order of a theme's projects alone, without saving the
theme, with `PUT /qualification/parts/:id/project_order` `{ projectOrder }` (gateway
`updatePartProjectOrder`; exactly the theme's projects, admins only). The content editor
(`/curriculum` in the user interface) uses both.

#### Profiles

A user writes their own profile (`user_profiles`, `/profiles/:id`; gateway `profile(userId)`,
`updateProfile(profile)`, which always saves the token's user): a teacher's contact details
(`contactInfo`, plain text), phone number (`phone`, digits, spaces, `+`, `-` and parentheses,
5–15 digits, kept as written), booking link (`bookingUrl`), a student's GitHub (`githubUrl`; a
user name becomes `https://github.com/<name>`), a home page (`websiteUrl`) and free text
(`about`, HTML sanitized by the user interface). Links must be http(s); `https://` is added
when missing. A field not given is kept, an empty one is cleared. A teacher's profile is seen
by all students and teachers, a student's by the teachers and the student
(`utils/profile.ts`). `teacherProfiles` (`/profiles/teachers`) lists the approved,
non-archived staff; for a student the teachers who follow the student's group come first
(`ownGroup`).

#### Projects done before OSSI 2 (old OSSI)

A student's earlier work does not move from the old OSSI. A reviewing teacher (ADMIN, TEACHER)
marks such projects done: `POST /students/:id/completed-projects` `{ projectIds, note?,
acknowledgeCompetences? }` (gateway `markStudentProjectsDone`, `utils/completed-projects.ts`).
A project not started is created as ACCEPTED, one at work or returned is accepted; an accepted
one is left as it is. The teacher is the reviewer and the note (default "Tehty vanhassa
OSSIssa.") the teacher's comment, unless the project has one already. The projects' osaamiset
are acknowledged (method PROJECT) unless `acknowledgeCompetences` is false. Logged as
PROJECT_MARK_DONE; the student gets no notification.

A unit is done on the board when all its projects are accepted, or when all its osaamiset are
acknowledged or the whole unit is: `GET /competences/students/:id/completed-units` (gateway
`Student.completedQualificationUnitIds`).

#### Ohjeet (instructions)

General instructions, e.g. how to connect to the VPN (`instructions`,
`handlers/instructions-router.ts`; gateway `instructions`, `instruction`, `createInstruction`,
`updateInstruction`, `deleteInstruction`). Each has a title, an optional category that groups
them, HTML content (sanitized by the user interface; images through `/images`) and an
audience: ALL (students and staff) or STAFF. Admins and teachers write them (the default rule of
`teacher-roles.ts`); counselors and students read, students only those for ALL. Listed by
category, those without one last, then by title. The last writer is kept in `updated_by_id`.

#### Vastuuohjaaja and HOKS discussions

Every student can have one vastuuohjaaja (`students.advisor_id`, a teacher), set by any approved
staff member (ADMIN, TEACHER, COUNSELOR), one by one or for a whole group
(`/advising/...`, `handlers/advising-router.ts`; gateway `studentAdvising`, `myAdvisees`,
`setStudentAdvisor`, `setGroupAdvisor`, `setInactivityAlertDays`, `addHoksDiscussion`,
`removeHoksDiscussion`). Staff record the days of HOKS discussions (`hoks_discussions`).
Every student should have one: the list of students (`GET /students`, gateway `students`)
gives each student's `advisor` (null without one), and the teachers' list marks those without.

`users.last_login_at` is every user's latest login: `logActivity` sets it for LOGIN and
FIRST_LOGIN (all ways of logging in); the migration filled it from the activity log.

Every hour (`utils/advisor.ts`) the advisor is told (`advisor_alerts`):
- INACTIVE: the student has not logged in for `inactivity_alert_days` (default 14, set per
  student, 0 = off), counted from the latest login, or from setting the advisor when none is
  known. Once per absence; a login starts a new one.
- HOKS_DUE: no HOKS discussion in 180 days (from the latest, or from setting the advisor),
  repeated every 30 days until one is recorded.
- DEMO_DEADLINE: a näyttö the student is doing or fixing has its deadline in 7 days or less
  (`project_id`, `deadline`). Once per deadline; a moved deadline is told again.

Each alert is an OSSI notification (`AdvisorAlertNotification`) at once, and once a day at
`ADVISOR_DIGEST_HOUR` (Finnish time, default 8) each advisor gets one email of the alerts
since the previous one (with `PUBLIC_URL` links). Without SMTP no email is sent.

#### Etenemissuunnitelma and opiskelutodistus

A student can have one etenemissuunnitelma (`study_schedules`, `handlers/study-schedule-router.ts`;
gateway `studySchedule`, `saveStudySchedule`, `removeStudySchedule`). Any approved staff member
saves or removes it (`PUT`/`DELETE /study-schedules/students/:id`); the student reads only their own
(`GET`). It keeps the title, the first school day (`start_date`), when the studies began
(`studies_start_date`, for the opiskelutodistus), the notes and two JSON lists:

- `rows`, in order: `{ key, kind: PROJECT | DEMO | OTHER, projectId, unitId, theme, label, days, note }`,
  `days` being school days (0–365). A row of a project removed since keeps its label without `projectId`.
- `breaks`: the student's own breaks `{ key, label, start, end }` (`YYYY-MM-DD`), e.g. internships.

The school's holidays and other days without teaching are shared by every plan (`school_holidays`,
`handlers/school-holidays-router.ts`; gateway `schoolHolidays`, `addSchoolHolidays`,
`updateSchoolHoliday`, `removeSchoolHoliday`): admins set them in Ylläpito → Lomat (`POST`, `PUT`,
`DELETE /school-holidays`), every logged-in teacher and student reads them (`GET`). A change moves
every plan's dates, as the plans keep only their rows. A holiday is at most 120 days.

The dates are not stored: the front computes them (`src/lib/study-schedule.ts`), skipping weekends,
Finnish public holidays (computed, not stored), the school's holidays and the student's own breaks,
and makes the PDFs in the browser. A plan reaching a school year without holidays tells so. The front makes the
opiskelutodistus from the HOKS and the plan without saving it; `POST /study-schedules/students/:id/certificate`
(gateway `logStudyCertificate`) only logs who made one. Activity: `STUDY_SCHEDULE_CREATE`,
`STUDY_SCHEDULE_UPDATE`, `STUDY_SCHEDULE_REMOVE`, `STUDY_CERTIFICATE_PRINT`.

#### Projects at work

Staff see the projects the students are doing (`GET /project-work`, `handlers/project-work-router.ts`;
gateway `projectWork`): every non-archived student's projects at work, to fix or waiting for review
(not accepted), with the student's group, the start, the teacher's deadline (`deadline_date`), the
project's duration and, for a group work, the team and all its members. `?groupId=` limits to a
group's students, `?projectId=` to one project. The front tells which are late as on the student's
board: the deadline, or else the duration in school days from the start.

#### Näytöt

A qualification unit's näyttö is a project of type `DEMO`. Anyone can read it, but a student starts it
(`POST /students/assignProjectToStudent`, otherwise 403) only when it is open (`utils/test-access.ts`,
as the TEST projects; gateway `testAccess`, `QualificationProject.testAccess`):

- UNIT_DONE: the student's projects in all the unit's themes are accepted, tests included, näytöt not;
- UNIT_ACKNOWLEDGED: the whole unit is acknowledged (`student_qualification_unit_completions`);
- COMPETENCES: the osaamiset of those projects are acknowledged;
- TEACHER: a teacher opened it for the student or the group (`/qualification/projects/:id/unlocks`).

At the start its deadline (`assigned_projects_for_students.deadline_date`) is set its `duration` in
school days ahead (`utils/school-days.ts`: weekdays without Finnish public holidays and the school's
holidays; the start day counts). Staff list the näytöt at work, to fix and waiting for review with
`GET /demos` (`?done=1` also those accepted in the last 90 days; gateway `demos`), with the student's
group and vastuuohjaaja. A teacher or an admin moves or clears the deadline
(`PUT /demos/students/:studentId/projects/:projectId/deadline { deadline }`, gateway `setDemoDeadline`;
activity `DEMO_DEADLINE_CHANGE`). The vastuuohjaaja is told of a near deadline (DEMO_DEADLINE above).

#### Images

Images in the rich text of themes and projects are stored in Postgres (`images`: the bytes,
type and size, who uploaded), so the database backup holds them too. The text keeps only
the image's address, `<img src="/images/<id>">`.

- `POST /images` on the gateway: the image's bytes as the body (`Content-Type: image/*`) and
  a teacher's token as `Authorization`. The gateway checks the token and passes the image on;
  the student management API (`handlers/image-router.ts`) allows the roles that may change
  things (ADMIN, TEACHER; not COUNSELOR or PENDING, nor students) and reads the type from the
  file's first bytes: only PNG, JPEG, WebP and GIF, at most 5 MB (`utils/images.ts`). Answers
  `{ success, id, url }`.
- `GET /images/:id` serves the image without a login, as an `<img>` cannot send one; the id
  is a random UUID, so an address cannot be guessed. An image never changes, so it is cached
  for a year (`immutable`).

The user interface makes large images smaller before uploading. Nginx passes `/images/` and
`/api/images/` to the gateway (`deploy/nginx/ossi2.esedu.fi.conf`, 6 MB body); apply it with
`APPLY_NGINX_CONF=1`. Images no longer in any text are not removed yet.

### 4) Notification API

Base URL (host): `http://localhost:3001/notifications`

Service liveness/readiness endpoints:

- `GET /health`
- `GET /ready`

Routes in `notification-server/src/handlers/notification-router.ts`:

- `GET /notifications`
- `GET /notifications/:id`
- `GET /notifications/unread_notification_count`
- `POST /notifications/:id/mark_as_read`
- `POST /notifications/send_notification`

### 5) Messaging Server

Base URL (host): `http://localhost:3002/graphql`

Service liveness/readiness endpoints:

- `GET /health`
- `GET /ready`

- GraphQL schema: `messaging-server/src/schema.ts`
- Resolvers: `messaging-server/src/resolvers.ts`
- Mongo models:
  - `messaging-server/src/models/message.ts`
  - `messaging-server/src/models/conversation.ts`
- Redis subscriptions and publish flow in `messaging-server/src/index.ts`

## Data and Migrations

Prisma schema and migrations:

- schema: `prisma-orm/prisma/schema.prisma`
- migrations: `prisma-orm/prisma/migrations`
- seed: `prisma-orm/prisma/seed.ts`

Commands:

- generate + build: `npm --workspace=prisma-orm run build`
- dev migrations: `npm --workspace=prisma-orm run migrate:dev`
- production migrations: `npm --workspace=prisma-orm run migrate:prod`
- seed: `npm run seed`
- Prisma Studio: `npm run studio`

## Environment Variables

Configured in root `.env`.

Core variables:

- Auth/security:
  - `JWT_SECRET_KEY`
  - `MS_CLIENT_ID`, `MS_TENANT_ID` (required by `auth-api`; ID tokens must be issued for this app registration in this tenant)
  - `DISABLE_ROLE_BASED_ACCESS_CONTROL` (only `true` disables checks, and it is ignored when `NODE_ENV=production`)
- Internal service routing:
  - `INTERNAL_AUTH_API_URL`
  - `INTERNAL_STUDENT_MANAGEMENT_API_URL`
  - `INTERNAL_NOTIFICATION_SERVER_URL`
  - `INTERNAL_MESSAGING_SERVER_URL`
- PostgreSQL:
  - `DATABASE_URL`
  - `DATABASE_URL_TEST`
  - `INTERNAL_DB_HOSTNAME`
  - `INTERNAL_DB_PORT`
  - `INTERNAL_DB_USERNAME`
  - `INTERNAL_DB_PASSWORD`
  - `INTERNAL_DB_DATABASE`
- Magic-link/email:
  - `APP_URL`
  - `SMTP_HOST`
  - `SMTP_PORT`
  - `SMTP_USER`
  - `SMTP_PASS`
- Feedback (Palaute → GitHub issues, optional):
  - `GITHUB_FEEDBACK_TOKEN` (fine-grained token, Issues read/write on the repository)
  - `GITHUB_FEEDBACK_REPO` (default `esedu-tivi/ossi2.0-front`)

## Development Workflow

1. `npm install`
2. `npm --workspace=prisma-orm run build`
3. `npm run dev`
4. run student-management test stack with `npm test`
5. run service smoke/integration tests:
   - `npm test -w auth-api`
   - `npm test -w api-gateway`
   - `npm test -w messaging-server`
   - `npm test -w notification-server`
6. stop stack with `npm stop`

## Production Deployment Workflow

Deployment files:

- GitHub image publish workflow: `.github/workflows/publish-ghcr.yml`
- Production compose: `deploy/docker-compose.prod.yml`
- Nginx proxy config: `deploy/nginx/ossi2.esedu.fi.conf`
- Server-side deploy script: `deploy/deploy-on-server.sh`

Production model:

- GitHub Actions builds and pushes images to GHCR
- deployment is manually executed on production server (inside VPN)

### Server-side deploy prerequisites

- Docker + Docker Compose plugin installed
- Nginx installed and managed by `systemctl` or `service`
- deploy user can run Docker and reload Nginx (directly or via `sudo`)
- DNS `ossi2.esedu.fi` points to the production server
- repository cloned on server (example `/opt/ossi-api`)
- production `.env` created at repo root on server

### Required environment variables for deploy script

- `GHCR_USERNAME`
- `GHCR_TOKEN`
- `GHCR_OWNER` (GitHub org/user owning GHCR images)
- `IMAGE_TAG` (optional, default `staging`)
- `APPLY_NGINX_CONF` (optional, default `0`; set `1` only when you want to apply `ossi2.esedu.fi` nginx config). It replaces `NGINX_CONF_DST` (default `/etc/nginx/sites-available/ossi2.esedu.fi`, the file `sites-enabled` links to), keeps a backup beside it and restores it if `nginx -t` fails. It never asks for a sudo password: without passwordless sudo it prints the commands for an admin instead.

### Manual deploy commands (run on server)

```bash
cd /opt/ossi-api
git pull
export GHCR_USERNAME="<ghcr-user>"
export GHCR_TOKEN="<ghcr-read-token>"
export GHCR_OWNER="<github-owner>"
export IMAGE_TAG="staging"
./deploy/deploy-on-server.sh
```

Alternative for parent-directory layout (`/srv/ossi2`):

```bash
cd /srv/ossi2
sudo -u ossi2 -H sh -lc '
  cd /srv/ossi2/ossi-api &&
  set -a &&
  . /srv/ossi2/.deploy.env &&
  set +a &&
  ./deploy/deploy-on-server.sh
'
```

You can also use wrapper script `deploy/run-from-parent.sh` from parent directory:

```bash
sudo -u ossi2 -H sh -lc '/srv/ossi2/ossi-api/deploy/run-from-parent.sh'
```

Apply Nginx config only when needed:

```bash
export APPLY_NGINX_CONF=1
./deploy/deploy-on-server.sh
```

### What the deploy script does

1. Validates required env vars and `.env`.
2. Logs Docker into GHCR.
3. Pulls latest images for selected tag.
4. Starts infra services (`db`, `redis`, `mongo`).
5. Runs Prisma migrations via `db-migrations`.
6. Starts backend services.
7. Optionally installs/reloads Nginx config for `ossi2.esedu.fi` only when `APPLY_NGINX_CONF=1`.

## Notes

- `student-management-api` initializes qualification data from ePeruste if DB is empty (`student-management-api/src/index.ts`).
- In test profile, migrations use `DATABASE_URL_TEST` via `docker-compose.test.yml`.

## Mallioppilaat (sample students)

Staff show OSSI from a student's side with three sample students, one per tutkintonimike
(Ohjelmistokehittäjä, Tietoverkkoasentaja, IT-tukihenkilö; `utils/sample-students.ts`,
`handlers/sample-students-router.ts`). They are `users.is_sample`, made when the list is first asked
for (`GET /sample-students`) on the peruste in force, completing the whole qualification with the
title and their mandatory units, in the group "Mallioppilaat". Their email is on the reserved
`.invalid` domain and their Entra object id is random, so nobody can log in as one.

- `POST /sample-students/:id/open` (any staff member) returns the student; the gateway
  (`openSampleStudent`) signs a student token for it, valid 8 hours, with `sampleOpenedBy` = the
  staff member. The front opens the view in a new tab whose sessionStorage holds that token.
- `POST /sample-students/:id/reset` (admins) removes everything the student has done and sets the
  initial state again.
- They show in the teachers' lists (marked "Malli"), so a review can be shown too. They are left
  out of the advisor alerts, a return notifies only `sampleOpenedBy`, they see and join only each
  other's group work teams, and `sendMail` drops `.invalid` addresses.

## External services

Admins add services that users open from OSSI's menu (Ylläpito > Ulkoiset palvelut,
`handlers/external-services-router.ts`), e.g. the TVP-simulaattori, without code changes. A service
has a slug (the token's audience and the front's `/launch/<slug>` address), a name, an address with
`{token}`, who sees it (students, staff) and a menu icon. Opening one (`POST
/external-services/:slug/launch`) gives the address with a launch token: a JWT signed with OSSI's
key (ES256, `utils/signing-key.ts`), living 60 seconds, with a `jti` for the service to accept it
once. Claims: `iss: "ossi"`, `aud` = slug, `sub` = the OSSI user id, `name`, `role` (`teacher` for
staff, `student`) and a student's `group`. Job supervisors and archived users get no services.

The signing key is made on first use and kept in `signing_keys`; only the public half leaves the
service: as JWKS at `/api/external/jwks.json` (gateway `controllers/external.ts`, public through
Nginx's `/api/external/`) and in each service's setup instructions in the admin page (the key as JWK
and PEM, the token's claims and example code for Node.js and Python). A service needs no secret. A
database backup holds the private key; if it leaks, delete the row: a new key is made on the next
launch, and the services take the new public key.
