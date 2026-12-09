// Changes of the curriculum notified to the teachers who follow it: a theme's changes go to the
// followers of the theme and of its unit, a unit's changes to the followers of the unit. The
// teacher who made the change is not notified. A notification links to the theme, the project
// or the unit (in that order) and tells what changed.

import prisma from "prisma-orm";
import { publishNotification } from "../redis.js";
import { followersOfParts } from "./teacher-scope.js";

export interface CurriculumChange {
    message: string;
    partId?: number | null;
    unitId?: number | null;
    projectId?: number | null;
}

/** The teachers to notify of a change of the themes and units, without the one who made it. */
export async function curriculumRecipients(followed: { partIds?: number[]; unitIds?: (number | null | undefined)[] }, editorId?: number) {
    const partIds = followed.partIds ?? [];
    const unitIds = (followed.unitIds ?? []).filter((id): id is number => id != null);
    if (partIds.length === 0 && unitIds.length === 0) return [];
    return (await followersOfParts(partIds, unitIds)).filter(id => id !== editorId);
}

export function sendCurriculumChange(change: CurriculumChange, recipients: number[]) {
    if (recipients.length === 0) return;
    publishNotification({ recipients, notification: { type: "CurriculumUpdate", ...change } });
}

/** Sends the change to the followers of the themes and units; a failure is only logged. */
export async function notifyCurriculumChange(change: CurriculumChange, followed: { partIds?: number[]; unitIds?: (number | null | undefined)[] }, editorId?: number) {
    try {
        sendCurriculumChange(change, await curriculumRecipients(followed, editorId));
    } catch (error) {
        console.error("Curriculum change not notified:", error);
    }
}

/** The name of a unit, for a message. */
export async function unitName(id: number | null | undefined) {
    if (id == null) return null;
    return (await prisma.qualificationUnit.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
}

const list = (names: string[]) => names.map(name => `"${name}"`).join(", ");
const projects = (names: string[]) => `${names.length === 1 ? "projekti" : "projektit"} ${list(names)}`;

export interface ThemeEdit {
    name: string;
    /** The name, description or materials changed. */
    detailsChanged: boolean;
    added: string[];
    removed: string[];
    /** The same projects in another order. */
    reordered: boolean;
    /** The unit the theme was moved to. */
    movedTo?: string | null;
}

/** What changed in a theme, or null when nothing did. */
export function themeEditMessage(edit: ThemeEdit): string | null {
    const changes = [
        edit.detailsChanged && "tiedot muuttuivat",
        edit.added.length > 0 && `lisättiin ${projects(edit.added)}`,
        edit.removed.length > 0 && `poistettiin ${projects(edit.removed)}`,
        edit.reordered && "projektien järjestys muuttui",
        edit.movedTo && `siirrettiin tutkinnonosaan "${edit.movedTo}"`,
    ].filter(Boolean);
    return changes.length ? `Teemaa "${edit.name}" muokattiin: ${changes.join(", ")}.` : null;
}

export interface ProjectEdit {
    name: string;
    detailsChanged: boolean;
    addedTo: string[];
    removedFrom: string[];
    /** The project was taken out of use, or back into use; undefined when not changed. */
    active?: boolean;
}

/** What changed in a project of a followed theme, or null when nothing did. */
export function projectEditMessage(edit: ProjectEdit): string | null {
    const changes = [
        edit.detailsChanged && "tiedot muuttuivat",
        edit.active === false && "otettiin pois käytöstä",
        edit.active === true && "otettiin käyttöön",
        edit.addedTo.length > 0 && `lisättiin ${edit.addedTo.length === 1 ? "teemaan" : "teemoihin"} ${list(edit.addedTo)}`,
        edit.removedFrom.length > 0 && `poistettiin ${edit.removedFrom.length === 1 ? "teemasta" : "teemoista"} ${list(edit.removedFrom)}`,
    ].filter(Boolean);
    return changes.length ? `Projektia "${edit.name}" muokattiin: ${changes.join(", ")}.` : null;
}

export interface ThemeSnapshot {
    id: number;
    name: string | null;
    description: string | null;
    materials: string | null;
    qualificationUnitId: number | null;
    projects: { qualificationProjects: { id: number; name: string } }[];
}

/** The theme with its unit and projects in order, for comparing before and after a change. */
export async function themeSnapshot(id: number): Promise<ThemeSnapshot | null> {
    return prisma.qualificationUnitPart.findUnique({
        where: { id },
        select: {
            id: true, name: true, description: true, materials: true, qualificationUnitId: true,
            projects: { orderBy: { partOrderIndex: "asc" }, select: { qualificationProjects: { select: { id: true, name: true } } } },
        },
    });
}

/** The change of a theme between two snapshots. */
export function themeEdit(before: ThemeSnapshot, after: ThemeSnapshot, unitName?: string | null): ThemeEdit {
    const projectsOf = (theme: ThemeSnapshot) => theme.projects.map(p => p.qualificationProjects);
    const beforeIds = projectsOf(before).map(p => p.id);
    const afterIds = projectsOf(after).map(p => p.id);
    const added = projectsOf(after).filter(p => !beforeIds.includes(p.id)).map(p => p.name);
    const removed = projectsOf(before).filter(p => !afterIds.includes(p.id)).map(p => p.name);
    const same = beforeIds.filter(id => afterIds.includes(id));
    return {
        name: after.name ?? before.name ?? "",
        detailsChanged: before.name !== after.name || before.description !== after.description || before.materials !== after.materials,
        added,
        removed,
        reordered: same.join() !== afterIds.filter(id => beforeIds.includes(id)).join(),
        movedTo: before.qualificationUnitId !== after.qualificationUnitId ? unitName ?? "" : null,
    };
}
