import type { Messages } from "../ko";

export const home: Messages["home"] = {
  layout: {
    maxSections: "You can add up to {max} home sections. Remove a section to add another.",
    unsaved: "Your home layout changes will not be saved.",
    partialSave: "Could not save the home sections. Please save again. ({error})",
    cropBackground: "Crop home background",
    title: "Home layout",
    apply: "Apply changes",
    dithering: "Uploaded images are displayed with a dithering effect.",
    replaceImage: "Replace image",
    chooseImage: "Choose image",
    remove: "Remove",
    undo: "Undo changes",
    preview: "Home background preview",
    noBackground: "No background set",
    sections: "Home sections",
    newSection: "New section",
    addSection: "Home section to add",
    noSections: "No sections to add",
    move: "{label}: reorder",
    reorder: "Reorder",
    limit: "{label} item limit",
    countUnit: "items",
    removeSection: "Remove from home"
  },
  list: {
    empty: "No titles to display"
  },
  screen: {
    edit: "Edit home layout",
    loadingLayout: "Loading home layout editor"
  }
};
