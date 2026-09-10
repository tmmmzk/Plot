// All writers return the complete preferences snapshot. Serialize them across
// screens so an older response cannot overwrite a newer theme or other setting.
export const preferencesMutationScope = { id: "user-preferences" };
