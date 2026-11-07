import { useT, type Translate } from "../../i18n";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState, type KeyboardEvent, type ReactNode } from "react";

import { getCharacterDetail, supportsCreditDetail } from "../../api/catalog";
import { ActionButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { SkeletonBlock, SkeletonLine, SkeletonRegion } from "../../components/ui/Skeleton";
import { CLIENT_CACHE_TTL_MS, MEDIA_GC_TIME_MS } from "../../lib/cache";
import { formatPartialDate } from "../../lib/format";
import { queryKeys } from "../../lib/queryKeys";
import type { CharacterAppearance, CharacterDetail, CreditDetail, CreditEntity, ItemSummary, PerformanceCredit, PersonDetail } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { characterAge, characterCreditPresentation, characterRoleLabel, characterSectionLabels, performanceRoleLines, personAge, tmdbDepartmentLabel, type CreditCard } from "./characterPresentation";
import { cx } from "../../lib/cx";
import detailStyles from "./detail.module.css";
import characterStyles from "./character-detail.module.css";

const genderLabels = (t: Translate): Record<string, string> => ({
  Female: t("detail.credits.female"),
  Male: t("detail.credits.male"),
  "Non-binary": t("detail.credits.nonBinary")
});
const genderLabel = (t: Translate, value: string | null) => value ? genderLabels(t)[value] ?? value : "";

/** The provider's profile of a card's character or person, for the detail step of the credits dialog. */
export function useCreditDetail(card: CreditCard | null) {
  const ref = card?.entity.ref;
  return useQuery({
    queryKey: queryKeys.characters.detail(ref?.provider ?? "", ref?.entity_type ?? "", ref?.provider_id ?? ""),
    queryFn: ({ signal }) => getCharacterDetail(card!.entity, signal),
    enabled: !!card && supportsCreditDetail(card.entity),
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: MEDIA_GC_TIME_MS
  });
}

export function CreditDetailBody({ card, detailQuery, onOpenRelated, preferences }: {
  card: CreditCard;
  detailQuery: ReturnType<typeof useCreditDetail>;
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const detail = detailQuery.data;
  return <>
    {detailQuery.isLoading && <CharacterDetailSkeleton label={characterSectionLabels(t, card.kind).loadingLabel} />}
    {detailQuery.error && <div className={characterStyles.detailError}><Notice state="error">{detailQuery.error.message}</Notice><ActionButton size="compact" onClick={() => detailQuery.refetch()}>{t("detail.retry")}</ActionButton></div>}
    {detail && <CharacterDetailContent detail={detail} fallback={card.entity} performances={card.performances} participationRole={card.participation?.participation_role} onOpenRelated={onOpenRelated} preferences={preferences} />}
  </>;
}

/** A character or person card, in the rail and in the whole list. One with a profile opens it. */
export function CreditCardItem({ card, onOpen, preferences }: {
  card: CreditCard;
  onOpen: (card: CreditCard, opener: HTMLElement) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const presentation = characterCreditPresentation(t, card, preferences.show_voice_actor_info);
  const content = <><Portrait imageUrl={card.entity.image_url} label={presentation.primary} /><div>
    <OverflowText as="strong" focusParent tooltip={presentation.primary}>{presentation.primary}</OverflowText>
    {presentation.secondary && <OverflowText tooltip={presentation.secondary}>{presentation.secondary}</OverflowText>}
    {presentation.tertiary && <OverflowText as="em" tooltip={presentation.tertiary}>{presentation.tertiary}</OverflowText>}
  </div></>;
  if (supportsCreditDetail(card.entity)) {
    return <button aria-haspopup="dialog" className={characterStyles.item} data-testid="credit-card" onClick={(event) => onOpen(card, event.currentTarget)} type="button">{content}</button>;
  }
  if (card.entity.external_url) {
    return <a className={characterStyles.item} data-testid="credit-card" href={card.entity.external_url} rel="noreferrer" target="_blank">{content}</a>;
  }
  return <div className={characterStyles.item} data-testid="credit-card">{content}</div>;
}

export function CreditCardSkeleton() {
  return <SkeletonRegion aria-hidden="true" className={cx(characterStyles.item, characterStyles.itemSkeleton)} sweep={false}>
    <SkeletonBlock className={characterStyles.image} />
    <div><SkeletonLine as="strong" className={characterStyles.itemSkeletonLine} /><SkeletonLine className={characterStyles.itemSkeletonLineShort} /></div>
  </SkeletonRegion>;
}

function CharacterDetailContent({
  detail,
  fallback,
  performances,
  participationRole,
  onOpenRelated,
  preferences
}: {
  detail: CreditDetail;
  fallback: CreditEntity;
  performances: PerformanceCredit[];
  participationRole?: string;
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
}) {
  if (detail.entity_type === "person") {
    return <CastDetailContent detail={detail} fallback={fallback} performances={performances} onOpenRelated={onOpenRelated} preferences={preferences} />;
  }
  return <CharacterProfileContent detail={detail} fallback={fallback} performances={performances} participationRole={participationRole} onOpenRelated={onOpenRelated} preferences={preferences} />;
}

function CharacterProfileContent({
  detail,
  fallback,
  performances,
  participationRole,
  onOpenRelated,
  preferences
}: {
  detail: CharacterDetail;
  fallback: CreditEntity;
  performances: PerformanceCredit[];
  participationRole?: string;
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const characterFacts = [
    [t("detail.credits.role"), characterRoleLabel(t, participationRole ?? "unknown")],
    [t("detail.credits.gender"), genderLabel(t, detail.gender)],
    [t("detail.credits.age"), characterAge(t, detail.age)],
    [t("detail.credits.height"), detail.height],
    [t("detail.credits.birthday"), formatPartialDate(detail.birth_date, preferences)],
    [t("detail.credits.bloodType"), detail.blood_type]
  ].filter((row): row is [string, string] => Boolean(row[1]));
  const alternativeNames = detail.alternative_names.filter(({ text }) => text !== detail.name && text !== detail.native_name);
  const voiceActors = performances.filter((credit) => credit.performance_type === "voice");

  return (
    <div className={characterStyles.detailContent}>
      <div className={characterStyles.detailLead}>
        <Portrait imageUrl={detail.image_url || fallback.image_url} label={detail.name} large />
        <div className={characterStyles.detailIdentity}>
          {detail.native_name && detail.native_name !== detail.name && <p>{detail.native_name}</p>}
          {!!alternativeNames.length && (
            <div className={characterStyles.detailAliases}>
              {alternativeNames.map((alias, index) => (
                <Fragment key={`${alias.text}:${alias.spoiler}`}>
                  {index > 0 && ", "}
                  {alias.spoiler ? <AliasSpoiler>{alias.text}</AliasSpoiler> : alias.text}
                </Fragment>
              ))}
            </div>
          )}
          {!!characterFacts.length && <DetailFacts rows={characterFacts} />}
        </div>
      </div>

      {detail.description && (
        <section className={characterStyles.detailSection}>
          <h3>{t("detail.credits.introduction")}</h3>
          <CharacterDescription description={detail.description} />
        </section>
      )}

      {preferences.show_voice_actor_info && voiceActors.length > 0 && (
        <section className={characterStyles.detailSection}>
          <h3>{t("detail.credits.voiceActors")}</h3>
          <div className={characterStyles.voiceActorList}>
            {voiceActors.map((credit, index) => {
              const actor = credit.performer;
              const externalUrl = actor.external_url;
              return (
                <div className={characterStyles.voiceActor} key={index}>
                  <Portrait imageUrl={actor.image_url} label={actor.name} />
                  <div className={characterStyles.voiceActorCopy}>
                    {externalUrl ? (
                      <a href={externalUrl} rel="noreferrer" target="_blank">
                        {actor.name}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                      </a>
                    ) : <strong>{actor.name}</strong>}
                    {actor.native_name && actor.native_name !== actor.name && <span>{actor.native_name}</span>}
                    {credit.language && <small>{credit.language === "ja" ? t("detail.credits.japanese") : credit.language}</small>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!!detail.appearances.length && (
        <section className={characterStyles.detailSection}>
          <h3>{t("detail.credits.appearances")}</h3>
          <div className={characterStyles.appearanceList}>
            {detail.appearances.map((appearance) => (
              <AppearanceCard
                appearance={appearance}
                key={`${appearance.media_type}:${appearance.source.id}`}
                openExternally={preferences.related_link_behavior === "external"}
                onOpen={() => onOpenRelated(appearance)}
              />
            ))}
          </div>
        </section>
      )}

      {detail.external_url && detail.entity_type === "character" && (
        <a className={characterStyles.detailSourceLink} href={detail.external_url} rel="noreferrer" target="_blank">
          {t("detail.credits.openAniList")}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
        </a>
      )}
    </div>
  );
}

function CastDetailContent({
  detail,
  fallback,
  performances,
  onOpenRelated,
  preferences
}: {
  detail: PersonDetail;
  fallback: CreditEntity;
  performances: PerformanceCredit[];
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
}) {
  const t = useT();
  const facts = [
    [t("detail.credits.occupations"), detail.occupations.map((department) => tmdbDepartmentLabel(t, department)).join(", ")],
    [t("detail.credits.gender"), genderLabel(t, detail.gender)],
    [t("detail.credits.age"), personAge(t, detail.birth_date, detail.death_date)],
    [t("detail.credits.birthDate"), formatPartialDate(detail.birth_date, preferences)],
    [t("detail.credits.deathDate"), formatPartialDate(detail.death_date, preferences)],
    [t("detail.credits.birthplace"), detail.home_town]
  ].filter((row): row is [string, string] => Boolean(row[1]));
  // The role belongs to the opened work, so it comes from the work's credits rather than the person profile.
  const roles = performanceRoleLines(t, performances);

  return (
    <div className={characterStyles.detailContent}>
      <div className={characterStyles.detailLead}>
        <Portrait imageUrl={detail.image_url || fallback.image_url} label={detail.name} large />
        <div className={characterStyles.detailIdentity}>
          {(!!roles.length || !!facts.length) && (
            <DetailFacts rows={facts}>
              {!!roles.length && (
                <div className={characterStyles.detailFactWide}>
                  <dt>{t("detail.credits.characterRole")}</dt>
                  <dd>{roles.map((line, index) => <span key={index}>{line}</span>)}</dd>
                </div>
              )}
            </DetailFacts>
          )}
        </div>
      </div>

      {detail.description && (
        <section className={characterStyles.detailSection}>
          <h3>{t("detail.credits.introduction")}</h3>
          <p className={characterStyles.detailDescription}>{detail.description}</p>
        </section>
      )}

      {!!detail.appearances.length && (
        <section className={characterStyles.detailSection}>
          <h3>{t("detail.credits.filmography")}</h3>
          <div className={characterStyles.appearanceList}>
            {detail.appearances.map((appearance) => (
              <AppearanceCard
                appearance={appearance}
                key={`${appearance.media_type}:${appearance.source.id}`}
                openExternally={preferences.related_link_behavior === "external"}
                onOpen={() => onOpenRelated(appearance)}
              />
            ))}
          </div>
        </section>
      )}

      {detail.external_url && (
        <a className={characterStyles.detailSourceLink} href={detail.external_url} rel="noreferrer" target="_blank">
          {t("detail.credits.openTmdb")}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
        </a>
      )}
    </div>
  );
}

function AppearanceCard({
  appearance,
  onOpen,
  openExternally
}: {
  appearance: CharacterAppearance;
  onOpen: () => void;
  openExternally: boolean;
}) {
  const t = useT();
  const metadata = [
    appearance.participation_role ? characterRoleLabel(t, appearance.participation_role) : appearance.character_name ?? "",
    appearance.release_year
  ].filter(Boolean).join(" · ");
  const content = (
    <>
      <span className={characterStyles.appearanceImage}>
        {appearance.images.poster.url ? <img alt="" loading="lazy" src={appearance.images.poster.url} /> : appearance.title.slice(0, 1)}
      </span>
      <span>
        <OverflowText as="strong" focusParent tooltip={appearance.title}>{appearance.title}</OverflowText>
        <OverflowText as="em" tooltip={metadata}>{metadata}</OverflowText>
      </span>
      {openExternally && appearance.source.url && <FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
    </>
  );
  if (openExternally && appearance.source.url) {
    return <a href={appearance.source.url} rel="noreferrer" target="_blank">{content}</a>;
  }
  return <button onClick={onOpen} type="button">{content}</button>;
}

function CharacterDescription({ description }: { description: string }) {
  const parts: Array<{ spoiler: boolean; text: string }> = [];
  const pattern = /~!([\s\S]*?)!~/g;
  let cursor = 0;
  for (const match of description.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ spoiler: false, text: description.slice(cursor, index) });
    parts.push({ spoiler: true, text: match[1] });
    cursor = index + match[0].length;
  }
  if (cursor < description.length) parts.push({ spoiler: false, text: description.slice(cursor) });

  return (
    <p className={characterStyles.detailDescription}>
      {parts.map((part, index) => part.spoiler
        ? <Spoiler key={index}>{part.text}</Spoiler>
        : part.text)}
    </p>
  );
}

function AliasSpoiler({ children }: { children: string }) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  const toggle = () => setRevealed((current) => !current);
  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggle();
  };

  return (
    <span
      aria-expanded={revealed}
      aria-label={revealed ? t("detail.credits.hideSpoiler") : t("detail.credits.showSpoiler")}
      className={cx(characterStyles.detailAliasSpoiler, revealed ? characterStyles.isRevealed : "")}
      onClick={toggle}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
    >
      {children}
    </span>
  );
}

function Spoiler({ children }: { children: string }) {
  const t = useT();
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      aria-expanded={revealed}
      aria-label={revealed ? t("detail.credits.hideSpoiler") : t("detail.credits.showSpoiler")}
      className={cx(characterStyles.detailSpoiler, revealed ? characterStyles.isRevealed : "")}
      onClick={() => setRevealed((current) => !current)}
      type="button"
    >
      {revealed ? children : t("detail.credits.spoiler")}
    </button>
  );
}

function DetailFacts({ children, rows }: { children?: ReactNode; rows: [string, string][] }) {
  return (
    <dl className={cx(detailStyles.factList, characterStyles.detailFacts)}>
      {children}
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function CharacterDetailSkeleton({ label }: { label: string }) {
  return (
    <SkeletonRegion announce={label} className={cx(characterStyles.detailContent, characterStyles.detailSkeleton)}>
      <div className={characterStyles.detailLead}>
        <SkeletonBlock className={characterStyles.detailPortrait} />
        <div className={characterStyles.detailSkeletonCopy}>
          <SkeletonBlock className={characterStyles.detailSkeletonLine} />
          <SkeletonBlock className={cx(characterStyles.detailSkeletonLine, characterStyles.detailSkeletonLineShort)} />
        </div>
      </div>
      <SkeletonBlock className={characterStyles.detailSkeletonParagraph} />
    </SkeletonRegion>
  );
}

function Portrait({ imageUrl, label, large = false }: { imageUrl: string | null; label: string; large?: boolean }) {
  return (
    <span className={cx(characterStyles.image, large ? characterStyles.detailPortrait : "")}>
      {imageUrl ? <img alt="" loading="lazy" src={imageUrl} /> : <span>{label.slice(0, 1)}</span>}
    </span>
  );
}
