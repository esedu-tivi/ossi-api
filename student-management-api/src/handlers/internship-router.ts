import express from "express";
import prisma, { type Internship } from "prisma-orm";
import { parseId } from "../utils/middleware.js";
import type { RequestWithId } from "../types.js";
import { checkIds, NeededType } from "../utils/checkIds.js";
import { assertCanActForStudent, getRequester } from "../utils/requester.js";

const router = express();

type InternshipWithoutId = Omit<Internship, "id">

/** A date from the form, or null when empty. `new Date(undefined)` is an Invalid Date, not null. */
const parseOptionalDate = (value: unknown) => {
  if (value == null || value === "") return null
  const date = new Date(value as string)
  return Number.isNaN(date.getTime()) ? null : date
}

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
