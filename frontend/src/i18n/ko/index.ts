import { app } from "./app";
import { auth } from "./auth";
import { settings } from "./settings";
import { setup } from "./setup";

/** The source messages; every other language fills the same keys. */
export const ko = { app, auth, setup, settings } as const;

type Widen<T> = { [Key in keyof T]: T[Key] extends string ? string : Widen<T[Key]> };
/** The shape every language follows: the Korean keys, with any text in place of the Korean. */
export type Messages = Widen<typeof ko>;

type Fill<T> = { [Key in keyof T]?: T[Key] extends string ? string : Fill<T[Key]> };
/** Another language's messages: any of the Korean keys, so a key not translated yet shows the Korean. */
export type Translation = Fill<Messages>;
