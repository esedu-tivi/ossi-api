import { type Resolver } from "../resolver.js"

const titles: Resolver<{ id: number }, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getQualificationTitles(parent.id);
}

const units: Resolver<{ id: number }, null> = async (parent, _, context) => {
    return await context.dataSources.studentManagementAPI.getQualificationUnits(parent.id);
}

export const Qualification = {
    titles,
    units
}
