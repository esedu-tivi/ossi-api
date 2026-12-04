// Checking a quick test (issue #82). A question is answered right when exactly its right
// options are chosen. The attempt keeps the questions' and options' texts, so it still reads
// right after the teacher changes the questions.

export interface QuizQuestionWithOptions {
    id: number
    text: string
    options: { id: number, text: string, isCorrect: boolean }[]
}

export interface QuizAnswer {
    questionId: number
    optionIds: number[]
}

export interface CheckedAnswer {
    questionId: number
    question: string
    chosen: string[]
    correct: boolean
}

export function checkQuiz(questions: QuizQuestionWithOptions[], answers: QuizAnswer[], passPercent: number) {
    const byQuestion = new Map(answers.map(a => [Number(a.questionId), new Set((a.optionIds ?? []).map(Number))]));
    const checked: CheckedAnswer[] = questions.map(question => {
        const chosen = byQuestion.get(question.id) ?? new Set<number>();
        const right = new Set(question.options.filter(o => o.isCorrect).map(o => o.id));
        const correct = chosen.size === right.size && [...chosen].every(id => right.has(id));
        return {
            questionId: question.id,
            question: question.text,
            chosen: question.options.filter(o => chosen.has(o.id)).map(o => o.text),
            correct,
        };
    });
    const correctCount = checked.filter(a => a.correct).length;
    const score = questions.length === 0 ? 0 : Math.round((correctCount / questions.length) * 100);
    return { answers: checked, correctCount, questionCount: questions.length, score, passed: questions.length > 0 && score >= passPercent };
}

export interface QuizQuestionInput {
    text?: unknown
    options?: { text?: unknown, isCorrect?: unknown }[]
}

/** Checks the teacher's questions; returns them cleaned, or a message of what is wrong. */
export function validateQuestions(input: unknown): { questions: { text: string, options: { text: string, isCorrect: boolean }[] }[] } | { error: string } {
    if (!Array.isArray(input)) return { error: "Kysymykset puuttuvat." };
    const questions = [];
    for (const [i, raw] of (input as QuizQuestionInput[]).entries()) {
        const number = i + 1;
        const text = typeof raw?.text === "string" ? raw.text.trim() : "";
        if (!text) return { error: `Kysymykseltä ${number} puuttuu teksti.` };
        const options = (Array.isArray(raw.options) ? raw.options : [])
            .map(o => ({ text: typeof o?.text === "string" ? o.text.trim() : "", isCorrect: o?.isCorrect === true }))
            .filter(o => o.text);
        if (options.length < 2) return { error: `Kysymyksessä ${number} pitää olla vähintään kaksi vaihtoehtoa.` };
        if (!options.some(o => o.isCorrect)) return { error: `Kysymyksessä ${number} pitää olla vähintään yksi oikea vastaus.` };
        questions.push({ text, options });
    }
    return { questions };
}
