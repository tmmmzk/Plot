import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useState, type KeyboardEvent } from "react";

import { getCharacterDetail } from "../../api/catalog";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton, Notice, OverflowText } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { CLIENT_CACHE_TTL_MS, STABLE_MEDIA_CACHE_TTL_MS } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import type { CharacterAppearance, CharacterCredit, CharacterDetail, CharacterPerson, RelatedMedia, VoiceActorCredit } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { characterCreditPresentation, characterDialogTitle, characterRoleLabel, characterSectionLabels, tmdbDepartmentLabel } from "./characterPresentation";

const genderLabels: Record<string, string> = {
  Female: "여성",
  Male: "남성",
  "Non-binary": "논바이너리"
};

export function CharacterSection({
  characters,
  mediaProviderId,
  mediaType,
  onOpenRelated,
  preferences,
  provider
}: {
  characters: CharacterCredit[];
  mediaProviderId: string;
  mediaType: string;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
  provider: string;
}) {
  const [selected, setSelected] = useState<CharacterCredit | null>(null);
  const labels = characterSectionLabels(provider);
  useEffect(() => setSelected(null), [mediaProviderId, mediaType, provider]);

  return (
    <section className="charactersSection detailSection">
      <DragScrollRail actions={<span className="sectionCount">{characters.length}명</span>} className="characterRail" heading={<h2>{labels.heading}</h2>} headingClassName="detailSectionHeading" itemCount={characters.length} label={labels.itemLabel}>
        {characters.map((character) => {
          const presentation = characterCreditPresentation(character, provider, preferences.show_voice_actor_info);
          return (
            <button
              aria-haspopup="dialog"
              className="characterItem"
              key={`${character.provider_id}:${character.name}:${character.voice_actor_name}`}
              onClick={() => setSelected(character)}
              type="button"
            >
              <Portrait imageUrl={character.image_url} label={presentation.primary} />
              <div>
                <OverflowText as="strong" focusParent tooltip={presentation.primary}>{presentation.primary}</OverflowText>
                {presentation.secondary && <OverflowText tooltip={presentation.secondary}>{presentation.secondary}</OverflowText>}
                {presentation.tertiary && <OverflowText as="em" tooltip={presentation.tertiary}>{presentation.tertiary}</OverflowText>}
              </div>
            </button>
          );
        })}
      </DragScrollRail>
      <DialogPresence>{selected && (
        <CharacterDetailDialog
          character={selected}
          mediaProviderId={mediaProviderId}
          mediaType={mediaType}
          onOpenRelated={onOpenRelated}
          preferences={preferences}
          provider={provider}
          onClose={() => setSelected(null)}
        />
      )}</DialogPresence>
    </section>
  );
}

function CharacterDetailDialog({
  character,
  mediaProviderId,
  mediaType,
  onClose,
  onOpenRelated,
  preferences,
  provider
}: {
  character: CharacterCredit;
  mediaProviderId: string;
  mediaType: string;
  onClose: () => void;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
  provider: string;
}) {
  const detailQuery = useQuery({
    queryKey: queryKeys.characters.detail(
      provider,
      character.provider_id || character.name,
      character.credit_id,
      mediaProviderId
    ),
    queryFn: ({ signal }) => getCharacterDetail(provider, mediaProviderId, mediaType, character, signal),
    staleTime: CLIENT_CACHE_TTL_MS,
    gcTime: STABLE_MEDIA_CACHE_TTL_MS
  });
  const detail = detailQuery.data;
  const labels = characterSectionLabels(provider);

  return (
    <DialogFrame className="characterDetailDialog" title={characterDialogTitle(detail, character, provider)} onClose={onClose}>
      {detailQuery.isLoading && <CharacterDetailSkeleton label={labels.loadingLabel} />}
      {detailQuery.error && (
        <div className="characterDetailError">
          <Notice state="error">{detailQuery.error.message}</Notice>
          <ActionButton size="compact" onClick={() => detailQuery.refetch()}>다시 시도</ActionButton>
        </div>
      )}
      {detail && (
        <CharacterDetailContent
          detail={detail}
          fallback={character}
          onOpenRelated={onOpenRelated}
          preferences={preferences}
        />
      )}
    </DialogFrame>
  );
}

function CharacterDetailContent({
  detail,
  fallback,
  onOpenRelated,
  preferences
}: {
  detail: CharacterDetail;
  fallback: CharacterCredit;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  preferences: UserPreferences;
}) {
  if (detail.entity_type === "cast" && detail.performer) {
    return (
      <CastDetailContent
        detail={detail}
        fallback={fallback}
        onOpenRelated={onOpenRelated}
        person={detail.performer}
        preferences={preferences}
      />
    );
  }

  const characterFacts = [
    ["역할", characterRoleLabel(detail.role)],
    ["성별", genderLabels[detail.gender] ?? detail.gender],
    ["나이", formatAge(detail.age)],
    ["키", detail.height],
    ["생일", formatPartialDate(detail.birth_date)],
    ["혈액형", detail.blood_type],
    ["출연", detail.episode_count !== null ? `${detail.episode_count}개 에피소드` : ""]
  ].filter((row): row is [string, string] => Boolean(row[1]));
  const alternativeNames = detail.alternative_names.filter(({ text }) => text !== detail.name && text !== detail.native_name);
  const voiceActors: VoiceActorCredit[] = fallback.voice_actors?.length
    ? fallback.voice_actors
    : fallback.voice_actor_name
      ? [{
          id: fallback.voice_actor_id,
          name: fallback.voice_actor_name,
          native_name: "",
          image_url: fallback.voice_actor_image_url,
          language: fallback.voice_actor_language,
          external_url: ""
        }]
      : [];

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

      {detail.provider_key === "anilist" && preferences.show_voice_actor_info && voiceActors.length > 0 && (
        <section className="characterDetailSection">
          <h3>성우</h3>
          <div className="characterVoiceActorList">
            {voiceActors.map((actor) => {
              const externalUrl = actor.external_url || (/^\d+$/.test(actor.id) ? `https://anilist.co/staff/${actor.id}` : "");
              return (
                <div className="characterVoiceActor" key={`${actor.id}:${actor.name}`}>
                  <Portrait imageUrl={actor.image_url} label={actor.name} />
                  <div className="characterVoiceActorCopy">
                    {externalUrl ? (
                      <a href={externalUrl} rel="noreferrer" target="_blank">
                        {actor.name}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                      </a>
                    ) : <strong>{actor.name}</strong>}
                    {actor.native_name && actor.native_name !== actor.name && <span>{actor.native_name}</span>}
                    {actor.language && <small>{actor.language === "Japanese" ? "일본어" : actor.language}</small>}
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
  onOpenRelated,
  person,
  preferences
}: {
  detail: CharacterDetail;
  fallback: CharacterCredit;
  onOpenRelated: (related: RelatedMedia, provider: string) => void;
  person: CharacterPerson;
  preferences: UserPreferences;
}) {
  const facts = [
    ["배역", detail.name && detail.name !== person.name ? detail.name : ""],
    ["출연 회차", detail.episode_count !== null ? `${detail.episode_count}화` : ""],
    ["분야", person.occupations.map(tmdbDepartmentLabel).join(", ")],
    ["성별", genderLabels[person.gender] ?? person.gender],
    ["나이", formatAge(person.age)],
    ["생년월일", formatPartialDate(person.birth_date)],
    ["사망일", formatPartialDate(person.death_date)],
    ["출생지", person.home_town],
    ["활동 기간", person.years_active]
  ].filter((row): row is [string, string] => Boolean(row[1]));

  return (
    <div className="characterDetailContent">
      <div className="characterDetailLead">
        <Portrait imageUrl={person.image_url || detail.image_url || fallback.image_url} label={person.name} large />
        <div className="characterDetailIdentity">
          {person.native_name && person.native_name !== person.name && <p>{person.native_name}</p>}
          {!!facts.length && <DetailFacts rows={facts} />}
        </div>
      </div>

      {person.description && (
        <section className="characterDetailSection">
          <h3>소개</h3>
          <p className="characterDetailDescription">{person.description}</p>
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

      {person.external_url && (
        <a className="characterDetailSourceLink" href={person.external_url} rel="noreferrer" target="_blank">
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
    appearance.role ? characterRoleLabel(appearance.role) : "",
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
    relation: appearance.role,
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

function DetailFacts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="factList characterDetailFacts">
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

function Portrait({ imageUrl, label, large = false }: { imageUrl: string; label: string; large?: boolean }) {
  return (
    <span className={`characterImage${large ? " characterDetailPortrait" : ""}`}>
      {imageUrl ? <img alt="" loading="lazy" src={imageUrl} /> : <span>{label.slice(0, 1)}</span>}
    </span>
  );
}

function formatPartialDate(value: string) {
  if (!value) return "";
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (full) return `${Number(full[1])}년 ${Number(full[2])}월 ${Number(full[3])}일`;
  const monthDay = /^(\d{2})-(\d{2})$/.exec(value);
  if (monthDay) return `${Number(monthDay[1])}월 ${Number(monthDay[2])}일`;
  const yearMonth = /^(\d{4})-(\d{2})$/.exec(value);
  if (yearMonth) return `${Number(yearMonth[1])}년 ${Number(yearMonth[2])}월`;
  return /^\d{4}$/.test(value) ? `${value}년` : value;
}

function formatAge(value: string) {
  const age = value.trim().replace(/[-–—]\s*$/, "");
  if (!age) return "";
  return /^\d+(?:\s*[-–—]\s*\d+)?$/.test(age) ? `${age}세` : age;
}
