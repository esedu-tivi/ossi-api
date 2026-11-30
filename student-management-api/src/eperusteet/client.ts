import axios from "axios";

// Public ePerusteet API (no authentication).
// https://eperusteet.opintopolku.fi/eperusteet-service/api/external
const BASE_URL = process.env.EPERUSTEET_API_URL ?? "https://eperusteet.opintopolku.fi/eperusteet-service/api/external";

// Ammatillinen koulutus: perustutkinto, ammattitutkinto, erikoisammattitutkinto.
export const VOCATIONAL_EDUCATION_TYPES = ["koulutustyyppi_1", "koulutustyyppi_11", "koulutustyyppi_12"];

// The API caps the page size at 50.
const PAGE_SIZE = 50;

const http = axios.create({
    baseURL: BASE_URL,
    timeout: 60_000,
    headers: { "User-Agent": "ossi-student-management-api", "Caller-Id": "ossi-student-management-api" },
});

export type LocalizedText = { fi?: string; sv?: string; en?: string };

export interface PerusteSummary {
    id: number;
    nimi: LocalizedText;
    diaarinumero?: string;
    koulutustyyppi?: string;
    voimassaoloAlkaa?: number | null;
    voimassaoloLoppuu?: number | null;
    siirtymaPaattyy?: number | null;
    julkaistu?: number | null;
    koulutukset?: { koulutuskoodiArvo?: string }[];
}

interface PerusteList {
    data: PerusteSummary[];
    sivu: number;
    sivuja: number;
}

/**
 * Lists vocational perusteet that are in force, in their transition period
 * or coming into force later. Expired perusteet (past the transition period)
 * are left out.
 */
export async function listVocationalPerusteet(): Promise<PerusteSummary[]> {
    const result: PerusteSummary[] = [];

    for (const koulutustyyppi of VOCATIONAL_EDUCATION_TYPES) {
        for (let sivu = 0; ; sivu++) {
            const { data } = await http.get<PerusteList>("/perusteet", {
                params: {
                    koulutustyyppi,
                    voimassa: true,
                    siirtyma: true,
                    tuleva: true,
                    poistunut: false,
                    sivu,
                    sivukoko: PAGE_SIZE,
                },
            });
            result.push(...data.data);
            if (sivu + 1 >= data.sivuja || data.data.length === 0) break;
        }
    }

    return result;
}

export function educationCodesOf(peruste: Pick<PerusteSummary, "koulutukset">): string[] {
    return (peruste.koulutukset ?? []).map(k => k.koulutuskoodiArvo).filter((code): code is string => !!code);
}

/** Full peruste document. The shape is large and loosely typed; see parser.ts. */
export async function fetchPeruste(perusteId: number): Promise<any> {
    const { data } = await http.get(`/peruste/${perusteId}`);
    return data;
}
