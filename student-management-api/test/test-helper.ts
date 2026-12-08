import prisma from "prisma-orm";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { savePeruste } from "../src/eperusteet/sync.js";
import type { ParsedPeruste } from "../src/eperusteet/parser.js";

export const initialProjects = [
  { name: 'TVP-Projekti 1', description: 'Description', materials: '-', duration: 100, isActive: true, includedInParts: [] },
  { name: 'TVP-Projekti 2', description: 'Description', materials: '-', duration: 100, isActive: true, includedInParts: [] },
  { name: 'TVP-Projekti 3', description: 'Description', materials: '-', duration: 100, isActive: true, includedInParts: [] },
  { name: 'TVP-Projekti 4', description: 'Description', materials: '-', duration: 100, isActive: true, includedInParts: [] },
  { name: 'TVP-Projekti 5', description: 'Description', materials: '-', duration: 100, isActive: true, includedInParts: [] }
];

export const initialProjectTags = [
  { name: 'Ohjelmointi' },
  { name: 'Ryhmätyö' },
  { name: 'Python' },
  { name: 'JavaScript' },
  { name: 'React' }
];

export const initialParts = [
  { unitOrderIndex: 1, name: 'TVP Teema 1', description: 'Description', materials: '-', qualificationUnitId: 6779606 },
  { unitOrderIndex: 2, name: 'TVP Teema 2', description: 'Description', materials: '-', qualificationUnitId: 6779606 },
  { unitOrderIndex: 3, name: 'TVP Teema 3', description: 'Description', materials: '-', qualificationUnitId: 6779606 },
  { unitOrderIndex: 4, name: 'Ohjelmointi Teema 1', description: 'Description', materials: '-', qualificationUnitId: 6816480 },
  { unitOrderIndex: 5, name: 'Ohjelmointi Teema 2', description: 'Description', materials: '-', qualificationUnitId: 6816480 },
  { unitOrderIndex: 6, name: 'Ohjelmointi Teema 3', description: 'Description', materials: '-', qualificationUnitId: 6816480 }
];

interface QualificationData {
  parsed: ParsedPeruste;
}

interface QualificationProject {
  name: string;
  description: string;
  materials: string;
  duration: number;
  isActive: boolean;
  includedInParts: any[];
}

export const writePartsAndProjectsTestBaseData = async (qualificationData: QualificationData): Promise<void> => {
  if ((await prisma.qualificationUnit.count()) === 0) {

    await savePeruste(qualificationData.parsed);
  }

  await prisma.$queryRawUnsafe(`TRUNCATE TABLE "qualification_projects" RESTART IDENTITY CASCADE`)
  await prisma.$queryRawUnsafe(`TRUNCATE TABLE "qualification_unit_parts" RESTART IDENTITY CASCADE`)

  await prisma.qualificationProject.createMany({
    data: initialProjects.map((project: QualificationProject) => ({
      name: project.name,
      description: project.description,
      materials: project.materials,
      duration: project.duration,
      isActive: project.isActive
    }))
  });

  await prisma.qualificationUnitPart.createMany({ data: initialParts });
}

/** A user for a test (a teacher is an admin unless a role is given); delete it with deleteTestUsers. */
export async function createTestUser(scope: 'STUDENT' | 'TEACHER' | 'JOB_SUPERVISOR', role: 'ADMIN' | 'TEACHER' | 'COUNSELOR' | 'PENDING' = 'ADMIN') {
  const user = await prisma.user.create({
    data: {
      firstName: 'Testi', lastName: scope, email: `${randomUUID()}@access.test`, phoneNumber: '-',
      scope, oid: randomUUID(),
    },
  });
  if (scope === 'STUDENT') await prisma.student.create({ data: { userId: user.id } });
  if (scope === 'TEACHER') await prisma.teacher.create({ data: { userId: user.id, role } });
  if (scope === 'JOB_SUPERVISOR') await prisma.jobSupervisor.create({ data: { userId: user.id } });
  return user.id;
}

export async function deleteTestUsers(ids: number[]) {
  await prisma.student.deleteMany({ where: { userId: { in: ids } } });
  await prisma.teacher.deleteMany({ where: { userId: { in: ids } } });
  await prisma.jobSupervisor.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

/** Authorization header of a user, as the API gateway forwards it. */
export const authAs = (id: number, type: string) => ({ Authorization: jwt.sign({ id, type }, 'test-secret') });
