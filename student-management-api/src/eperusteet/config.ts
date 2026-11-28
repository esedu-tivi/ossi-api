const splitCodes = (value: string) => value.split(",").map(code => code.trim()).filter(Boolean);

export const qualificationSyncConfig = {
    /**
     * Koulutuskoodit to import from ePerusteet. Every peruste of these qualifications
     * that is in force, in its transition period or coming into force is imported.
     *   341102 Tieto- ja viestintätekniikan perustutkinto
     *   351407 Sähkö- ja automaatioalan perustutkinto
     */
    educationCodes: splitCodes(process.env.EPERUSTEET_EDUCATION_CODES ?? "341102,351407"),
    intervalHours: Number(process.env.EPERUSTEET_SYNC_INTERVAL_HOURS ?? 24),
    enabled: process.env.EPERUSTEET_SYNC_ENABLED !== "false" && process.env.NODE_ENV !== "test",
};

/** Qualification given to new students when the client does not name one. */
export const DEFAULT_STUDENT_EDUCATION_CODE = process.env.DEFAULT_STUDENT_EDUCATION_CODE ?? "341102";
