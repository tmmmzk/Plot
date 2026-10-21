import "./register-theme";
/* 표지 스타일 */ import "./cover-style";
import "./poster-style"; // 포스터 스타일
import * as labels from "./labels";
import { formatTitle } from "./format";
import styles from "./card.module.css";
import { cx } from "../../src/lib/cx";

export const labelNames = () => Object.keys(labels);
export const hasLabel = () => "movie" in labels;
export const title = (value: string) => formatTitle(value);
export const cardClass = () => styles.card;
export const wideCardClass = (wide: boolean) => cx(styles.card, wide && "wide");
