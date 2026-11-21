import { tracking } from "./tracking";
import { tools } from "./tools";
import { home } from "./home";
import { library } from "./library";
import { discover } from "./discover";
import { apiErrors } from "./apiErrors";
import { calendar } from "./calendar";
import { timeline } from "./timeline";
import { stats } from "./stats";
import { lists } from "./lists";
import { detail } from "./detail";
import { common } from "./common";
import { media } from "./media";
import { app } from "./app";
import { auth } from "./auth";
import { settings } from "./settings";
import { setup } from "./setup";

/** The source messages; every other language fills the same keys. */
export const ko = { app, auth, setup, settings, common, media, detail, lists, stats, timeline, calendar, tracking, tools, home, library, discover, apiErrors } as const;

type Widen<T> = { [Key in keyof T]: T[Key] extends string ? string : Widen<T[Key]> };
/** The shape every language follows: every Korean key, with that language's text. A text not translated yet is the
 * Korean copied as is, so translating is only rewriting values. */
export type Messages = Widen<typeof ko>;
