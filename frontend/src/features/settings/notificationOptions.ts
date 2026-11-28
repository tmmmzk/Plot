import { type PlainMessageKey } from "../../i18n";

export const leadOptions: Array<[number, PlainMessageKey]> = [
  [0, "settings.notificationLead.atRelease"], [10, "settings.notificationLead.tenMinutes"], [30, "settings.notificationLead.thirtyMinutes"], [60, "settings.notificationLead.oneHour"],
  [180, "settings.notificationLead.threeHours"], [1_440, "settings.notificationLead.oneDay"], [10_080, "settings.notificationLead.oneWeek"]
];
