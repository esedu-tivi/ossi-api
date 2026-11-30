// The old OSSI's content model. The parsing and the content model are shared with the
// teachers' import in OSSI 2 (student-management-api/src/legacy-ossi/legacy.ts); this
// file only reads the tables from the chosen source (dump or content API, source.ts).

import { LEGACY_TABLES, parseLegacyTables, type LegacyData } from "../../student-management-api/src/legacy-ossi/legacy.js";
import { readSourceTables, type LegacySource } from "./source.js";

export {
    cleanText, parseThemeCode,
    type LegacyArea, type LegacyCurriculum, type LegacyData, type LegacyProject, type LegacyThemeDay, type LegacyUnit,
} from "../../student-management-api/src/legacy-ossi/legacy.js";

export async function loadLegacyData(source: LegacySource): Promise<LegacyData> {
    return parseLegacyTables(await readSourceTables(source, LEGACY_TABLES));
}
