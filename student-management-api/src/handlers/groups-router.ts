// Student groups (issue #69).
//
//   GET /groups   all groups with their number of students, by name

import express from "express";
import prisma from "prisma-orm";

const router = express.Router();

router.get("/", async (_req, res, next) => {
    try {
        const groups = await prisma.studentGroup.findMany({
            select: { id: true, groupName: true, _count: { select: { students: true } } },
            orderBy: { groupName: "asc" },
        });
        res.json({
            status: 200,
            success: true,
            // groupId is the group's name, as in the teacher's group settings.
            studentGroups: groups.map(group => ({ id: group.id, groupId: group.groupName, studentCount: group._count.students })),
        });
    } catch (error) {
        next(error);
    }
});

export { router as GroupsRouter };
