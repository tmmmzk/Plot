import type { Messages } from "../ko";

export const common: Messages["common"] = {
  artwork: {
    poster: "Poster",
    backdrop: "Background",
    homeBackground: "Home background",
    listCover: "List cover",
    invalidType: "Only PNG, JPEG, and WebP images are supported",
    tooLarge: "Choose an image under 15 MB",
    emptyFile: "Cannot use an empty image file"
  },
  format: {
    hours: "{value} hr",
    unknownStart: "Unknown start date",
    unknownEnd: "Unknown end date",
    noDates: "No dates",
    pageQuantity: "{value}p",
    estimatedPageQuantity: "~{value}p",
    chapterQuantity: "Ch. {value}",
    estimatedChapterQuantity: "~Ch. {value}",
    volumeQuantity: "Vol. {value}",
    estimatedVolumeQuantity: "~Vol. {value}",
    wordSeparator: ", ",
    numberRange: "{min}–{max}",
    dateRange: "{start} – {end}",
    dateFrom: "{start} –",
    dateUntil: "– {end}"
  },
  librarySelectors: {
    playthrough: {
      watch: "Rewatch #{repeat}",
      read: "Reread #{repeat}",
      play: "Replay #{repeat}"
    },
    score: "{value} pts",
    readingRecords: "Reading history",
    playRecords: "Play history",
    watchRecords: "Watch history"
  },
  nextRelease: {
    today: "Today",
    daysUntil: "In {daysUntil}d"
  },
  passkeys: {
    unsupported: "Passkeys are not supported in this browser",
    registrationFailed: "Passkey registration was cancelled or returned an invalid response",
    loginTimedOut: "Passkey login was cancelled or timed out",
    loginFailed: "Passkey login was cancelled or returned an invalid response"
  },
  artworkCropStage: {
    cropAndSave: "Crop and save",
    saving: "Saving",
    cannotProcessImage: "Cannot process image",
    imageProcessingFailed: "Could not process image",
    loadingImage: "Loading image",
    cropArea: "{label} crop area. Drag the image or use the arrow keys to adjust the position.",
    imageReadFailed: "Could not read image",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    resetAdjustments: "Reset adjustments",
    cancel: "Cancel",
    zoomLabel: "Zoom"
  },
  artworkFocusStage: {
    save: "Save",
    focusPosition: "Choose the focal point. Currently {x}% horizontal, {y}% vertical.",
    loadingImage: "Loading image",
    imageReadFailed: "Could not read image",
    listCover: "List cover",
    listCoverPreview: "List cover preview",
    desktopPreview: "Desktop background preview",
    mobile: "Mobile",
    mobilePreview: "Mobile background preview",
    center: "Center",
    cancel: "Cancel",
    saving: "Saving"
  },
  artworkOption: {
    reset: "Reset to default",
    customImage: "Custom image",
    defaultImage: "Default image",
    preview: "{title} preview",
    noImage: "No image",
    replace: "Replace",
    upload: "Upload",
    adjustPosition: "Adjust position",
    resetting: "Resetting"
  },
  destructiveActionConfirm: {
    cancel: "Cancel",
    loading: "{confirmLabel}…"
  },
  dialogConfirm: {
    cancel: "Cancel"
  },
  dialogFrame: {
    back: "Back",
    discardDescription: "Your changes will not be saved.",
    continueEditing: "Keep editing",
    close: "Close",
    discardTitle: "Close without saving?"
  },
  toast: {
    notifications: "Notifications",
    closeNotification: "Dismiss notification"
  },
  posterCards: {
    workList: "Title list",
    openDetail: "View details for {title}",
    nextEpisode: "{season}Episode {episodes}{schedule}",
    nextEpisodes: "{season}Episodes {episodes}{schedule}",
    accessibleTitle: "{title}{description}{nextRelease}",
    quickProgress: "Quick progress for {controlName}",
    decreaseProgress: "Decrease progress for {controlName} by 1",
    increaseProgress: "Increase progress for {controlName} by 1",
    changeFailed: "Could not update",
    nextSchedule: ", next release: {nextReleaseText}"
  },
  posterSkeleton: {
    loading: "Loading titles"
  },
  dragScrollRail: {
    navigation: "{label} navigation",
    previous: "{label}: previous",
    next: "{label}: next"
  },
  searchResultCard: {
    openDetail: "View details for {title}"
  },
  searchSkeleton: {
    loading: "Loading search results"
  },
  copyButton: {
    copied: "{label} copied",
    copy: "{label}: copy"
  },
  copyableLinkField: {
    copyFailed: "Could not copy automatically. Select the link above and copy it."
  },
  iconButton: {
    loading: "{label}…"
  },
  loadingSpinner: {
    refreshing: "Refreshing details"
  },
  pagination: {
    navigation: "Search pagination",
    previous: "Previous",
    page: "Page {page}",
    next: "Next"
  },
  passwordField: {
    hidePassword: "Hide password",
    showPassword: "Show password",
    hide: "Hide",
    show: "Show"
  },
  rangeInput: {
    minimumLabel: "{ariaLabel} (minimum)",
    minimum: "Min",
    maximumLabel: "{ariaLabel} (maximum)",
    maximum: "Max",
    separator: "–"
  },
  secretInput: {
    removedPlaceholder: "Existing value will be removed when saved",
    undoRemove: "Undo remove",
    removeStored: "Remove saved value"
  },
  tokenSelect: {
    maxSelected: "You can select up to {maxValues}",
    remove: "Remove {value}"
  },
  auth: {
    exportFailed: "Could not export data"
  },
  calendarSubscription: {
    downloadFailed: "Could not download calendar file"
  },
  catalog: {
    unsupportedDetail: "Details are not available for this person or character"
  },
  client: {
    csrfFailed: "Could not prepare security token",
    responseReadFailed: "Could not read server response",
    serverFailed: "The server could not process the request. Please try again shortly.",
    hostRejected: "The server rejected this host address. Check the server’s host configuration.",
    invalidRequest: "Please check your request",
    invalidResponse: "Invalid server response format",
    timeout: "The request timed out",
    connectionFailed: "Could not connect to the server. Please try again shortly."
  },
  searchProblems: {
    late: "Took too long to respond and was excluded from these search results",
    searchUnreadable: "Could not read the search response. Please try again.",
    responseUnreadable: "Could not read the response. Please try again.",
    disabled: "Provider is disabled"
  }
};
