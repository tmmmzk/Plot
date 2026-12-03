import type { Messages } from "../ko";

export const setup: Messages["setup"] = {
  titles: {
    welcome: "Welcome to Plot",
    import: "Import existing data?",
    basics: "Display settings",
    providers: "Provider settings",
    complete: "You’re all set"
  },
  importedInLibrary: "Your imported entries are saved in your library.",
  skip: "Skip",
  next: "Next",
  previous: "Previous",
  start: "Get started",
  stepNavigation: "Onboarding navigation",
  theme: "Theme",
  dateFormat: "Date format",
  timeFormat: "Time format",
  backup: {
    title: "Plot backup",
    description: "Imports your library, lists, entries, and display settings.",
    chooseFile: "Choose file",
    chooseAnotherFile: "Choose another file",
    import: "Import",
    importing: "Importing",
    cancelFile: "Clear selection",
    imported: "Imported {media:title/titles} and {trackings:entry/entries}",
    tooLarge: "Choose a file under 25 MB",
    empty: "This file is empty. Please choose a valid backup file.",
    notJson: "Choose a JSON file exported from Plot",
    preferencesNotRefreshed: "Entries were imported, but display settings could not be refreshed. Check your settings on the next screen."
  },
  saveOrCancelProviders: "Save or cancel your changes"
};
