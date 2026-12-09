import express from "express";
import prisma, { type Internship } from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import type { RequestWithId } from "../types.js";
import { checkIds, NeededType } from "../utils/checkIds.js";
import { assertCanActForStudent, getRequester } from "../utils/requester.js";
import { HttpError } from "../classes/HttpError.js";
import { checkCommentContent, diaryCommentInclude, diaryCommentNotification, toDiaryComment } from "../utils/internship-diary.js";
import { publishNotification } from "../redis.js";
import { internshipCompetences } from "../utils/internship-competences.js";
import { finnishDate } from "../utils/worktime.js";

const router = express();

type InternshipWithoutId = Omit<Internship, "id">

/** A date from the form, or null when empty. `new Date(undefined)` is an Invalid Date, not null. */
const parseOptionalDate = (value: unknown) => {
  if (value == null || value === "") return null
  const date = new Date(value as string)
  return Number.isNaN(date.getTime()) ? null : date
}

// A teacher comments on the workdays of the internship diary (työpäiväkirja), and changes and
// removes their own comments. The job supervisor sees them too; the student is notified.
//
//   POST   /internship/:id/entries/:entryId/comments   { content }
//   PUT    /internship/comments/:commentId              { content } own comment
//   DELETE /internship/comments/:commentId              own comment

const parsePositive = (value: string | undefined, name: string) => {
  const id = Number(value)
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Virheellinen ${name}.`)
  return id
}

/** The requesting teacher's id: only teachers comment here (the role check leaves out counselors). */
function commentingTeacher(req: express.Request) {
  const requester = getRequester(req)
  if (requester?.type !== "TEACHER") throw new HttpError(403, "Vain opettaja voi kommentoida työpäiväkirjaa täällä.")
  return requester.id
}

/** The teacher's own comment. */
async function findOwnTeacherComment(teacherId: number, commentId: number) {
  const comment = await prisma.internshipDiaryComment.findUnique({ where: { id: commentId } })
  if (!comment || comment.authorId !== teacherId) throw new HttpError(404, "Kommenttia ei löytynyt.")
  return comment
}

router.post("/:id/entries/:entryId/comments", parseId, async (req: RequestWithId & { params: { entryId: string } }, res, next) => {
  try {
    const teacherId = commentingTeacher(req)
    const internship = await prisma.internship.findUnique({ where: { id: req.id }, include: { workplace: { select: { name: true } } } })
    if (!internship) throw new HttpError(404, "Harjoittelujaksoa ei löytynyt.")
    const entry = await prisma.worktimeEntries.findFirst({
      where: { id: parsePositive(req.params.entryId, "työpäivä"), internshipId: internship.id },
      select: { id: true, studentId: true, startDate: true },
    })
    if (!entry) throw new HttpError(404, "Työpäivää ei löytynyt.")

    const comment = await prisma.internshipDiaryComment.create({
      data: { entryId: entry.id, authorId: teacherId, content: checkCommentContent(req.body?.content) },
      include: diaryCommentInclude.include,
    })
    if (comment.author) {
      publishNotification(diaryCommentNotification({
        studentId: entry.studentId,
        internshipId: internship.id,
        entryId: entry.id,
        entryDate: entry.startDate,
        commenter: comment.author,
        workplaceName: internship.workplace?.name ?? null,
        byTeacher: true,
      }))
    }
    res.json({ status: 200, success: true, comment: toDiaryComment(comment) })
  } catch (error) {
    next(error)
  }
})

router.put("/comments/:commentId", async (req, res, next) => {
  try {
    const teacherId = commentingTeacher(req)
    const current = await findOwnTeacherComment(teacherId, parsePositive(req.params.commentId, "kommentti"))
    const comment = await prisma.internshipDiaryComment.update({
      where: { id: current.id },
      data: { content: checkCommentContent(req.body?.content) },
      include: diaryCommentInclude.include,
    })
    res.json({ status: 200, success: true, comment: toDiaryComment(comment) })
  } catch (error) {
    next(error)
  }
})

router.delete("/comments/:commentId", async (req, res, next) => {
  try {
    const teacherId = commentingTeacher(req)
    const comment = await findOwnTeacherComment(teacherId, parsePositive(req.params.commentId, "kommentti"))
    await prisma.internshipDiaryComment.delete({ where: { id: comment.id } })
    res.json({ status: 200, success: true })
  } catch (error) {
    next(error)
  }
})

// All internships for teachers (and counselors): who is where, supervised by whom, and how
// the work diary goes. The status is by the day in Finland: CURRENT from the first to the
// last day, UPCOMING before it (also without dates), ENDED after it.
//
//   GET /internship
export type InternshipStatus = "CURRENT" | "UPCOMING" | "ENDED"

export function internshipStatus(internship: { startDate: Date | null, endDate: Date | null }, now = new Date()): InternshipStatus {
  const today = finnishDate(now)
  if (internship.endDate && finnishDate(internship.endDate) < today) return "ENDED"
  if (!internship.startDate || finnishDate(internship.startDate) > today) return "UPCOMING"
  return "CURRENT"
}

const person = (user: { id: number, firstName: string, lastName: string } | null | undefined) =>
  user ? { id: user.id, firstName: user.firstName, lastName: user.lastName } : null

router.get("/", async (req, res, next) => {
  try {
    const requester = getRequester(req)
    if (requester && requester.type !== "TEACHER") throw new HttpError(403, "Vain henkilökunta näkee kaikki harjoittelujaksot.")
    const userSelect = { select: { id: true, firstName: true, lastName: true } }
    const internships = await prisma.internship.findMany({
      include: {
        student: { select: { users: userSelect, group: { select: { groupName: true } } } },
        jobSupervisor: { select: { users: { select: { id: true, firstName: true, lastName: true, email: true, phoneNumber: true } } } },
        teacher: { select: { users: userSelect } },
        workplace: { select: { id: true, name: true } },
        qualificationUnit: { select: { id: true, name: true } },
        worktimeEntries: { select: { startDate: true, reviewStatus: true } },
      },
      orderBy: [{ startDate: "desc" }, { id: "desc" }],
    })
    const now = new Date()
    res.json({
      status: 200,
      success: true,
      internships: internships.map(internship => ({
        id: internship.id,
        startDate: internship.startDate,
        endDate: internship.endDate,
        status: internshipStatus(internship, now),
        student: internship.student ? { ...person(internship.student.users)!, groupName: internship.student.group?.groupName ?? null } : null,
        workplace: internship.workplace,
        jobSupervisor: internship.jobSupervisor ? internship.jobSupervisor.users : null,
        teacher: person(internship.teacher?.users),
        qualificationUnit: internship.qualificationUnit,
        workdayCount: internship.worktimeEntries.length,
        unreviewedCount: internship.worktimeEntries.filter(entry => entry.reviewStatus == null).length,
        lastEntryAt: internship.worktimeEntries.reduce<Date | null>((last, entry) => !last || entry.startDate > last ? entry.startDate : last, null),
      })),
    })
  } catch (error) {
    next(error)
  }
})

// The osaamiset of an internship's unit with what the student has gained and the job
// supervisor's observations, for a teacher or the student (the id is the internship's).
//
//   GET /internship/:id/competences
router.get("/:id/competences", parseId, async (req: RequestWithId, res, next) => {
  try {
    const internship = await prisma.internship.findUnique({ where: { id: req.id } })
    if (!internship) throw new HttpError(404, "Harjoittelujaksoa ei löytynyt.")
    if (internship.studentUserId == null) assertCanActForStudent(getRequester(req), -1)
    else assertCanActForStudent(getRequester(req), internship.studentUserId)
    res.json({ status: 200, success: true, competences: await internshipCompetences(internship) })
  } catch (error) {
    next(error)
  }
})

// A student's internships: for a teacher, or for the student themselves.
router.get("/:id", parseId, async (req: RequestWithId, res, next) => {
  try {
    assertCanActForStudent(getRequester(req), req.id)
    const internships = await prisma.internship.findMany({
      where: { studentUserId: req.id },
      include: {
        workplace: true,
        jobSupervisor: {
          include: {
            users: true
          }
        },
        teacher: {
          include: {
            users: true
          },
        },
        qualificationUnit: true
      }
    })

    const parsedInternships = internships.map(internship => ({
      id: internship.id,
      info: internship.info,
      startDate: internship.startDate,
      endDate: internship.endDate,
      workplace: internship.workplace ? {
        id: internship.workplace.id || null,
        name: internship.workplace.name || null,
        jobSupervisor: internship.jobSupervisor ? {
          id: internship.jobSupervisor.users.id || null,
          firstName: internship.jobSupervisor.users.firstName || null,
          lastName: internship.jobSupervisor.users.lastName || null,
          email: internship.jobSupervisor.users.email || null,
          phoneNumber: internship.jobSupervisor.users.phoneNumber || null,
        } : null,
      } : null,
      teacher: internship.teacher ? {
        id: internship.teacher.users.id || null,
        firstName: internship.teacher.users.firstName || null,
        lastName: internship.teacher.users.lastName || null,
        email: internship.teacher.users.email || null,
      } : null,
      qualificationUnit: internship.qualificationUnit ? {
        id: internship.qualificationUnit.id || null,
        name: internship.qualificationUnit.name || null,
      } : null,
    }))

    res.json({
      status: 200,
      success: true,
      internships: parsedInternships
    })
  }
  catch (error) {
    next(error)
  }
})

router.post("/", async (req, res, next) => {
  try {
    const { startDate, endDate, info, workplaceId, teacherId, studentId, jobSupervisorId, qualificationUnitId } = req.body.internship

    const parsedInternship: InternshipWithoutId = {
      startDate: parseOptionalDate(startDate),
      endDate: parseOptionalDate(endDate),
      info: info || null,
      workplaceId: workplaceId ? Number(workplaceId) : null,
      teacherUserId: teacherId ? Number(teacherId) : null,
      studentUserId: studentId ? Number(studentId) : null,
      jobSupervisorUserId: jobSupervisorId ? Number(jobSupervisorId) : null,
      qualificationUnitId: qualificationUnitId ? Number(qualificationUnitId) : null
    }

    const createdInternship = await prisma.internship.create({
      data: parsedInternship
    })

    console.log("createdInternship:", createdInternship)

    res.json({
      status: 201,
      success: true,
      internship: createdInternship
    })
  }
  catch (error) {
    next(error)
  }
})

router.delete("/:id", parseId, async (req: RequestWithId, res, next) => {
  try {
    await prisma.internship.delete({ where: { id: req.id } })

    res.json({
      status: 204,
      success: true
    })
  }
  catch (error) {
    next(error)
  }
})

router.put("/:id", parseId, async (req: RequestWithId, res, next) => {
  try {
    const { startDate, endDate, info, workplaceId, teacherId, studentId, jobSupervisorId, qualificationUnitId } = req.body.internship

    const parsedInternship: InternshipWithoutId = {
      startDate: parseOptionalDate(startDate),
      endDate: parseOptionalDate(endDate),
      info: info || null,
      workplaceId: workplaceId ? Number(workplaceId) : null,
      teacherUserId: teacherId ? Number(teacherId) : null,
      studentUserId: studentId ? Number(studentId) : null,
      jobSupervisorUserId: jobSupervisorId ? Number(jobSupervisorId) : null,
      qualificationUnitId: qualificationUnitId ? Number(qualificationUnitId) : null
    }

    const editedInternship = await prisma.internship.update({
      where: { id: req.id },
      data: parsedInternship,
      include: {
        qualificationUnit: true,
        teacher: {
          include: {
            users: true
          }
        },
        jobSupervisor: {
          include: {
            users: true
          }
        },
        workplace: true,
      }
    })

    const parsedEditedInternship = {
      id: editedInternship.id,
      startDate: editedInternship.startDate || null,
      endDate: editedInternship.endDate || null,
      info: editedInternship.info || null,
      workplace: editedInternship.workplace ? {
        ...editedInternship.workplace,
        jobSupervisor: editedInternship.jobSupervisor ? {
          id: editedInternship.jobSupervisor.users.id,
          firstName: editedInternship.jobSupervisor.users.firstName,
          lastName: editedInternship.jobSupervisor.users.lastName,
          email: editedInternship.jobSupervisor.users.email
        } : null
      } : null,
      teacher: editedInternship.teacher ? {
        id: editedInternship.teacher.users.id,
        firstName: editedInternship.teacher.users.firstName,
        lastName: editedInternship.teacher.users.lastName,
        email: editedInternship.teacher.users.email
      } : null,
      qualificationUnit: editedInternship.qualificationUnit ? {
        id: editedInternship.qualificationUnit.id,
        name: editedInternship.qualificationUnit.name
      } : null
    }

    res.json({
      status: 200,
      success: true,
      editedInternship: parsedEditedInternship
    })

  }
  catch (error) {
    next(error)
  }
})

export const InternshipRouter = router
