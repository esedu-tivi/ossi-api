// A student's units, themes and projects carry the student's id down the tree, so a field of a
// project (its test lock) can be resolved for that student when a teacher looks at their board.

export type ForStudent = { forStudentId?: number | string };

/** The list with each item marked for the student; anything else as it is. */
export const forStudent = <T>(list: T, studentId: number | string | undefined): T => {
    if (studentId == null || !Array.isArray(list)) return list;
    return list.map(item => (item && typeof item === "object" ? { ...item, forStudentId: studentId } : item)) as T;
};
