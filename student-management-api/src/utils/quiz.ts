// Checking a quick test (issue #82) or a test (#83). A multiple choice question is answered
// right when exactly its right options are chosen; an open question is not scored but kept for a
// teacher to review. The attempt keeps the questions' and options' texts, so it still reads
// right after the teacher changes the questions.

export interface QuizQuestionWithOptions {
    id: number
    type?: "CHOICE" | "OPEN"
    text: string
    options: { id: number, text: string, isCorrect: boolean }[]
}

export interface QuizAnswer {
    questionId: number
    optionIds?: number[]
    /** The answer to an open question. */
    text?: string
}

export interface CheckedAnswer {
    questionId: number
    question: string
    chosen: string[]
    /** null for an open question: a teacher reviews it. */
    correct: boolean | null
    open?: boolean
    text?: string
}

export function checkQuiz(questions: QuizQuestionWithOptions[], answers: QuizAnswer[], passPercent: number) {
    const byQuestion = new Map(answers.map(a => [Number(a.questionId), a]));
    const checked: CheckedAnswer[] = questions.map(question => {
        const answer = byQuestion.get(question.id);
        if (question.type === "OPEN") {
            return { questionId: question.id, question: question.text, chosen: [], correct: null, open: true, text: (answer?.text ?? "").trim() };
        }
        const chosen = new Set((answer?.optionIds ?? []).map(Number));
        const right = new Set(question.options.filter(o => o.isCorrect).map(o => o.id));
        const correct = chosen.size === right.size && [...chosen].every(id => right.has(id));
        return {
            questionId: question.id,
            question: question.text,
            chosen: question.options.filter(o => chosen.has(o.id)).map(o => o.text),
            correct,
        };
    });
    // The score is of the multiple choice questions; open ones a teacher reviews.
    const choices = checked.filter(a => !a.open);
    const correctCount = choices.filter(a => a.correct).length;
    const openCount = checked.length - choices.length;
    const score = choices.length === 0 ? 100 : Math.round((correctCount / choices.length) * 100);
    return {
        answers: checked, correctCount, questionCount: choices.length, openCount, score,
        passed: questions.length > 0 && score >= passPercent,
    };
}

export interface QuizQuestionInput {
    type?: unknown
    text?: unknown
    options?: { text?: unknown, isCorrect?: unknown }[]
}

/** Checks the teacher's questions; returns them cleaned, or a message of what is wrong. Open questions only in a test. */
export function validateQuestions(input: unknown, allowOpen = false): { questions: { type: "CHOICE" | "OPEN", text: string, options: { text: string, isCorrect: boolean }[] }[] } | { error: string } {
    if (!Array.isArray(input)) return { error: "Kysymykset puuttuvat." };
    const questions = [];
    for (const [i, raw] of (input as QuizQuestionInput[]).entries()) {
        const number = i + 1;
        const text = typeof raw?.text === "string" ? raw.text.trim() : "";
        if (!text) return { error: `Kysymykseltä ${number} puuttuu teksti.` };
        if (raw.type === "OPEN") {
            if (!allowOpen) return { error: "Avoimia kysymyksiä voi olla vain testissä." };
            questions.push({ type: "OPEN" as const, text, options: [] });
            continue;
        }
        const options = (Array.isArray(raw.options) ? raw.options : [])
            .map(o => ({ text: typeof o?.text === "string" ? o.text.trim() : "", isCorrect: o?.isCorrect === true }))
            .filter(o => o.text);
        if (options.length < 2) return { error: `Kysymyksessä ${number} pitää olla vähintään kaksi vaihtoehtoa.` };
        if (!options.some(o => o.isCorrect)) return { error: `Kysymyksessä ${number} pitää olla vähintään yksi oikea vastaus.` };
        questions.push({ type: "CHOICE" as const, text, options });
    }
    return { questions };
}
