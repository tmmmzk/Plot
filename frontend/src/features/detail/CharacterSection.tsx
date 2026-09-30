import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useState, type KeyboardEvent, type ReactNode } from "react";

import { getCharacterDetail, supportsCreditDetail } from "../../api/catalog";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { CLIENT_CACHE_TTL_MS, STABLE_MEDIA_CACHE_TTL_MS } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import type { CatalogCredits, CharacterAppearance, CharacterDetail, CreditDetail, CreditEntity, PerformanceCredit, PersonDetail, RelatedMedia } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { creditCards, characterCreditPresentation, characterRoleLabel, characterSectionLabels, performanceRoleLines, tmdbDepartmentLabel, type CreditCard } from "./characterPresentation";

const genderLabels: Record<string, string> = {
  Female: "여성",
  Male: "남성",
  "Non-binary": "논바이너리"
};
const genderLabel = (value: string | null) => value ? genderLabels[value] ?? value : "";

export function CharacterSection({ credits, mediaProviderId, mediaType, onOpenRelated, preferences, seriesScope = false }: {
  credits: CatalogCredits;
  mediaProviderId: string;
  mediaType: string;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
  seriesScope?: boolean;
}) {
  const [selected, setSelected] = useState<CreditCard | null>(null);
  const cards = creditCards(credits, preferences.show_voice_actor_info);
  useEffect(() => setSelected(null), [mediaProviderId, mediaType]);
  return <section className="charactersSection detailSection">
    {(["character", "person"] as const).map((kind) => {
      const group = cards.filter((card) => card.kind === kind);
      if (!group.length) return null;
      const labels = characterSectionLabels(kind);
      return <div className="characterGroup" key={kind}>
        <DragScrollRail actions={<span className="sectionCount">{group.length}명</span>} className="characterRail" heading={<h2>{labels.heading}</h2>} headingClassName="detailSectionHeading" itemCount={group.length} label={labels.itemLabel}>
          {group.map((card, index) => {
            const presentation = characterCreditPresentation(card, preferences.show_voice_actor_info);
            const content = <><Portrait imageUrl={card.entity.image_url} label={presentation.primary} /><div>
              <OverflowText as="strong" focusParent tooltip={presentation.primary}>{presentation.primary}</OverflowText>
              {presentation.secondary && <OverflowText tooltip={presentation.secondary}>{presentation.secondary}</OverflowText>}
              {presentation.tertiary && <OverflowText as="em" tooltip={presentation.tertiary}>{presentation.tertiary}</OverflowText>}
            </div></>;
            return supportsCreditDetail(card.entity)
              ? <button aria-haspopup="dialog" className="characterItem" key={index} onClick={() => setSelected(card)} type="button">{content}</button>
              : card.entity.external_url
                ? <a className="characterItem" href={card.entity.external_url} key={index} rel="noreferrer" target="_blank">{content}</a>
              : <div className="characterItem" key={index}>{content}</div>;
          })}
        </DragScrollRail>
        {seriesScope && kind === "person" && <p className="characterCollectionNote">시리즈 전체 출연진이며, 출연 회차도 시리즈 전체 기준입니다.</p>}
      </div>;
    })}
    <DialogPresence>{selected && <CharacterDetailDialog card={selected} onOpenRelated={onOpenRelated} preferences={preferences} onClose={() => setSelected(null)} />}</DialogPresence>
  </section>;
}

function CharacterDetailDialog({ card, onClose, onOpenRelated, preferences }: {
  card: CreditCard;
  onClose: () => void;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
}) {
  const ref = card.entity.ref;
  const detailQuery = useQuery({
    queryKey: queryKeys.characters.detail(ref?.provider ?? "", ref?.entity_type ?? "", ref?.provider_id ?? ""),
    queryFn: ({ signal }) => getCharacterDetail(card.entity, signal),
    enabled: supportsCreditDetail(card.entity),
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const detail = detailQuery.data;
  const labels = characterSectionLabels(card.kind);
  return <DialogFrame className="characterDetailDialog" title={detail?.name || card.entity.name} onClose={onClose}>
    {detailQuery.isLoading && <CharacterDetailSkeleton label={labels.loadingLabel} />}
    {detailQuery.error && <div className="characterDetailError"><Notice state="error">{detailQuery.error.message}</Notice><ActionButton size="compact" onClick={() => detailQuery.refetch()}>다시 시도</ActionButton></div>}
    {detail && <CharacterDetailContent detail={detail} fallback={card.entity} performances={card.performances} participationRole={card.participation?.participation_role} onOpenRelated={onOpenRelated} preferences={preferences} />}
  </DialogFrame>;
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
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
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
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
}) {
  const characterFacts = [
    ["역할", characterRoleLabel(participationRole ?? "unknown")],
    ["성별", genderLabel(detail.gender)],
    ["나이", formatAge(detail.age)],
    ["키", detail.height],
    ["생일", formatPartialDate(detail.birth_date)],
    ["혈액형", detail.blood_type]
  ].filter((row): row is [string, string] => Boolean(row[1]));
  const alternativeNames = detail.alternative_names.filter(({ text }) => text !== detail.name && text !== detail.native_name);
  const voiceActors = performances.filter((credit) => credit.performance_type === "voice");

  return (
    <div className="characterDetailContent">
      <div className="characterDetailLead">
        <Portrait imageUrl={detail.image_url || fallback.image_url} label={detail.name} large />
        <div className="characterDetailIdentity">
          {detail.native_name && detail.native_name !== detail.name && <p>{detail.native_name}</p>}
          {!!alternativeNames.length && (
            <div className="characterDetailAliases">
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
        <section className="characterDetailSection">
          <h3>소개</h3>
          <CharacterDescription description={detail.description} />
        </section>
      )}

      {preferences.show_voice_actor_info && voiceActors.length > 0 && (
        <section className="characterDetailSection">
          <h3>성우</h3>
          <div className="characterVoiceActorList">
            {voiceActors.map((credit, index) => {
              const actor = credit.performer;
              const externalUrl = actor.external_url;
              return (
                <div className="characterVoiceActor" key={index}>
                  <Portrait imageUrl={actor.image_url} label={actor.name} />
                  <div className="characterVoiceActorCopy">
                    {externalUrl ? (
                      <a href={externalUrl} rel="noreferrer" target="_blank">
                        {actor.name}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                      </a>
                    ) : <strong>{actor.name}</strong>}
                    {actor.native_name && actor.native_name !== actor.name && <span>{actor.native_name}</span>}
                    {credit.language && <small>{credit.language === "ja" ? "일본어" : credit.language}</small>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!!detail.appearances.length && (
        <section className="characterDetailSection">
          <h3>등장 작품</h3>
          <div className="characterAppearanceList">
            {detail.appearances.map((appearance) => (
              <AppearanceCard
                appearance={appearance}
                key={`${appearance.media_type}:${appearance.provider_id}`}
                openExternally={preferences.related_link_behavior === "external"}
                onOpen={() => onOpenRelated(appearanceToRelatedMedia(appearance), detail.provider_key)}
              />
            ))}
          </div>
        </section>
      )}

      {detail.external_url && detail.entity_type === "character" && (
        <a className="characterDetailSourceLink" href={detail.external_url} rel="noreferrer" target="_blank">
          AniList에서 캐릭터 보기
          <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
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
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
}) {
  const facts = [
    ["분야", detail.occupations.map(tmdbDepartmentLabel).join(", ")],
    ["성별", genderLabel(detail.gender)],
    ["나이", formatAge(detail.age)],
    ["생년월일", formatPartialDate(detail.birth_date)],
    ["사망일", formatPartialDate(detail.death_date)],
    ["출생지", detail.home_town]
  ].filter((row): row is [string, string] => Boolean(row[1]));
  // The role belongs to the opened work, so it comes from the work's credits rather than the person profile.
  const roles = performanceRoleLines(performances);

  return (
    <div className="characterDetailContent">
      <div className="characterDetailLead">
        <Portrait imageUrl={detail.image_url || fallback.image_url} label={detail.name} large />
        <div className="characterDetailIdentity">
          {(!!roles.length || !!facts.length) && (
            <DetailFacts rows={facts}>
              {!!roles.length && (
                <div className="characterDetailFactWide">
                  <dt>배역</dt>
                  <dd>{roles.map((line, index) => <span key={index}>{line}</span>)}</dd>
                </div>
              )}
            </DetailFacts>
          )}
        </div>
      </div>

      {detail.description && (
        <section className="characterDetailSection">
          <h3>소개</h3>
          <p className="characterDetailDescription">{detail.description}</p>
        </section>
      )}

      {!!detail.appearances.length && (
        <section className="characterDetailSection">
          <h3>출연작</h3>
          <div className="characterAppearanceList">
            {detail.appearances.map((appearance) => (
              <AppearanceCard
                appearance={appearance}
                key={`${appearance.media_type}:${appearance.provider_id}`}
                openExternally={preferences.related_link_behavior === "external"}
                onOpen={() => onOpenRelated(appearanceToRelatedMedia(appearance), detail.provider_key)}
              />
            ))}
          </div>
        </section>
      )}

      {detail.external_url && (
        <a className="characterDetailSourceLink" href={detail.external_url} rel="noreferrer" target="_blank">
          TMDB에서 인물 보기
          <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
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
  const metadata = [
    appearance.participation_role ? characterRoleLabel(appearance.participation_role) : appearance.character_name ?? "",
    appearance.release_year
  ].filter(Boolean).join(" · ");
  const content = (
    <>
      <span className="characterAppearanceImage">
        {appearance.image_url ? <img alt="" loading="lazy" src={appearance.image_url} /> : appearance.title.slice(0, 1)}
      </span>
      <span>
        <OverflowText as="strong" focusParent tooltip={appearance.title}>{appearance.title}</OverflowText>
        <OverflowText as="em" tooltip={metadata}>{metadata}</OverflowText>
      </span>
      {openExternally && appearance.external_url && <FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
    </>
  );
  if (openExternally && appearance.external_url) {
    return <a href={appearance.external_url} rel="noreferrer" target="_blank">{content}</a>;
  }
  return <button onClick={onOpen} type="button">{content}</button>;
}

function appearanceToRelatedMedia(appearance: CharacterAppearance): RelatedMedia {
  return {
    id: appearance.provider_id,
    title: appearance.title,
    subtitle: appearance.subtitle,
    relation: appearance.participation_role || appearance.character_name || "",
    media_type: appearance.media_type,
    poster_url: appearance.image_url,
    external_url: appearance.external_url,
    release_year: appearance.release_year
  };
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
    <p className="characterDetailDescription">
      {parts.map((part, index) => part.spoiler
        ? <Spoiler key={index}>{part.text}</Spoiler>
        : part.text)}
    </p>
  );
}

function AliasSpoiler({ children }: { children: string }) {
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
      aria-label={revealed ? "스포일러 숨기기" : "스포일러 보기"}
      className={`characterDetailAliasSpoiler${revealed ? " isRevealed" : ""}`}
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
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      aria-expanded={revealed}
      aria-label={revealed ? "스포일러 숨기기" : "스포일러 보기"}
      className={`characterDetailSpoiler${revealed ? " isRevealed" : ""}`}
      onClick={() => setRevealed((current) => !current)}
      type="button"
    >
      {revealed ? children : "스포일러"}
    </button>
  );
}

function DetailFacts({ children, rows }: { children?: ReactNode; rows: [string, string][] }) {
  return (
    <dl className="factList characterDetailFacts">
      {children}
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function CharacterDetailSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-label={label} className="characterDetailContent characterDetailSkeleton skeletonRegion">
      <div className="characterDetailLead">
        <span className="characterDetailPortrait skeletonBlock" />
        <div className="characterDetailSkeletonCopy">
          <span className="skeletonBlock" />
          <span className="skeletonBlock isShort" />
        </div>
      </div>
      <span className="characterDetailSkeletonParagraph skeletonBlock" />
    </div>
  );
}

function Portrait({ imageUrl, label, large = false }: { imageUrl: string | null; label: string; large?: boolean }) {
  return (
    <span className={`characterImage${large ? " characterDetailPortrait" : ""}`}>
      {imageUrl ? <img alt="" loading="lazy" src={imageUrl} /> : <span>{label.slice(0, 1)}</span>}
    </span>
  );
}

function formatPartialDate(value: string | null) {
  if (!value) return "";
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (full) return `${Number(full[1])}년 ${Number(full[2])}월 ${Number(full[3])}일`;
  const monthDay = /^(\d{2})-(\d{2})$/.exec(value);
  if (monthDay) return `${Number(monthDay[1])}월 ${Number(monthDay[2])}일`;
  const yearMonth = /^(\d{4})-(\d{2})$/.exec(value);
  if (yearMonth) return `${Number(yearMonth[1])}년 ${Number(yearMonth[2])}월`;
  return /^\d{4}$/.test(value) ? `${value}년` : value;
}

function formatAge(value: string | null) {
  const age = (value ?? "").trim().replace(/[-–—]\s*$/, "");
  if (!age) return "";
  return /^\d+(?:\s*[-–—]\s*\d+)?$/.test(age) ? `${age}세` : age;
}
