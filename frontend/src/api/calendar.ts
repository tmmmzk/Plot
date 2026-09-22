// Compatibility exports; new code treats schedules as a media-domain resource.
export {
  getReleaseEvents as getReleaseCalendar,
  refreshReleaseSchedules as refreshReleaseCalendar
} from "./releaseSchedules";
