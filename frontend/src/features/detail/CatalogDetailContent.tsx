import { useT } from "../../i18n";
import { CharacterSection, CharacterSectionSkeleton } from "./CharacterSection";
import { expectedCreditKind, hasCredits } from "./characterPresentation";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { faArrowUpRightFromSquare, faListUl, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type ReactNode, useState } from "react";

import { getProviderName, summaryToSearchResult } from "../../lib/mediaDefinitions";
import {
  GameTimeToBeatSection,
  HeroScoreSummary,
  MediaHero,
  SynopsisDialog,
  hasGameTimeToBeat
} from "./MediaOverview";
import { AddTrackingDialog } from "../tracking/TrackingDialogs";
import type { LibraryRecord } from "../../types/library";
import type { CatalogDetail, ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { ActionButton, DetailSection, IconButton, LoadError } from "../../components/ui";
import { LoadingAnnouncement } from "../../components/ui/Skeleton";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { AddToListDialog } from "../lists/AddToListDialog";
import { isDetailLoading, type createCatalogDetailModel, type DetailLoading } from "./detailModels";
import { NextReleaseSection } from "./NextReleaseSection";
import { FactsSkeleton, factRowsFor, ScoreCardsSkeleton } from "./DetailSkeleton";
import { cx } from "../../lib/cx";
import heroStyles from "./detail-hero.module.css";
import detailStyles from "./detail.module.css";

export function CatalogDetailContent({
  addLabel,
  artworkPointColor,
  headingContent,
  children,
  onOpenSeries,
  creditGroup,
  error,
  loading,
  model,
  nextRelease,
  onOpenCatalog,
  onOpenDetail,
  onRetry,
  preferences,
  result,
  retrying
}: {
  addLabel?: string;
  // What the server found; undefined until the details arrive.
  artworkPointColor: string | null | undefined;
  headingContent?: ReactNode;
  // A season page opens its series from the title.
  onOpenSeries?: () => void;
  children: (openRelated: (work: ItemSummary) => void) => ReactNode;
  // A season page's season, whose own cast the full list reads.
  creditGroup?: string;
  error?: string;
  // The parts that wait for the work's details, or on a season page for that season.
  loading?: DetailLoading;
  model: ReturnType<typeof createCatalogDetailModel>;
  nextRelease?: CatalogDetail["next_release"];
  onOpenCatalog: (result: SearchResult) => void;
  // `replace` opens the library's screen in place of this one, as for a work just added from it.
  onOpenDetail: (entryId: number, entry?: LibraryRecord, replace?: boolean) => void;
  // Reads the work's details again once they failed.
  onRetry: () => void;
  preferences: UserPreferences;
  result: SearchResult;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [addingToList, setAddingToList] = useState(false);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const { credits, displayCatalog, displayTitle, enrichedResult, rows, posterUrl } = model;
  const { game } = enrichedResult.catalog;
  // An Open Library edition is the same work, so it opens in the category this one shows.
  const openRelated = (work: ItemSummary) => onOpenCatalog({
    ...summaryToSearchResult(work),
    ...(work.source.provider === "open-library" && work.source.id.startsWith("/books/")
      ? { context_category: result.context_category || enrichedResult.classification?.automatic } : {})
  });
  const hasTimeToBeat = result.media_type === "game" && hasGameTimeToBeat(game);
  const hasOverviewContent = hasTimeToBeat || hasCredits(credits) || !!loading?.cast;

  return (
    <section className={detailStyles.screen}>
      {/* One word for the page: its parts wait as busy regions of their own, without each speaking up. */}
      {isDetailLoading(loading) && <LoadingAnnouncement>{t("detail.loading.detail")}</LoadingAnnouncement>}
      <MediaHero
        actions={(
          <>
            {/* Adding takes the category and totals the details give. */}
            <ActionButton variant="primary" className={detailStyles.catalogPrimaryAction} disabled={loading?.actions} onClick={() => setAdding(true)} size="large" type="button">
              <FontAwesomeIcon icon={faPlus} />{addLabel ?? t("detail.catalog.add")}
            </ActionButton>
            {/* The same button as on a library work's page, so adding to the library stays the one primary action. */}
            <IconButton
              className={heroStyles.addToListButton}
              disabled={loading?.actions}
              label={t("detail.catalog.addToList")}
              onClick={() => setAddingToList(true)}
              title={t("detail.catalog.addToList")}
            >
              <FontAwesomeIcon icon={faListUl} />
            </IconButton>
          </>
        )}
        artworkPointColor={artworkPointColor}
        backdrop={{ url: enrichedResult.images.backdrop.url }}
        description={displayCatalog.overview?.description ?? ""}
        genres={displayCatalog.overview?.genres ?? []}
        headingContent={headingContent}
        loading={loading}
        onOpenTitle={onOpenSeries}
        originalTitle={enrichedResult.original_title}
        posterUrl={posterUrl}
        scoreSummary={loading?.score ? <ScoreCardsSkeleton /> : (
          <HeroScoreSummary item={{ ...enrichedResult, catalog: displayCatalog }} />
        )}
        title={displayTitle}
        onReadMore={() => setSynopsisOpen(true)}
      />
      {error && (
        <div className={detailStyles.stateNotice}>
          <LoadError disabled={retrying} message={error} onRetry={onRetry} />
        </div>
      )}
      <div className={cx(detailStyles.body, detailStyles.catalogDetailBody, hasOverviewContent ? detailStyles.hasOverviewContent : "")}>
        {hasOverviewContent && (
          <div className={cx(detailStyles.primary, detailStyles.catalogDetailPrimary)}>
            {hasTimeToBeat && <GameTimeToBeatSection game={game} />}
            {loading?.cast ? <CharacterSectionSkeleton kind={expectedCreditKind(result) ?? "person"} /> : hasCredits(credits) && (
              <CharacterSection
                credits={credits}
                onOpenRelated={openRelated}
                preferences={preferences}
                source={{ kind: "catalog", result, group: creditGroup }}
              />
            )}
          </div>
        )}
        <div className={detailStyles.aside}>
          {nextRelease && (
            <NextReleaseSection nextRelease={nextRelease} preferences={preferences} />
          )}
          <DetailSection className={detailStyles.factsSection}>
            <h2>{t("detail.metadata.heading")}</h2>
            {loading?.facts ? <FactsSkeleton rows={factRowsFor(result.media_type, creditGroup !== undefined)} /> : (
              <dl className={detailStyles.factList}>
                {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                <div>
                  <dt>{t("detail.metadata.provider")}</dt>
                  <dd>{result.source.url ? <a href={result.source.url} rel="noreferrer" target="_blank">{getProviderName(t, result.source.provider)}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a> : getProviderName(t, result.source.provider)}</dd>
                </div>
              </dl>
            )}
          </DetailSection>
        </div>
      </div>
      {children(openRelated)}
      <DialogPresence>{synopsisOpen && <SynopsisDialog description={displayCatalog.overview?.description ?? ""} title={displayTitle} onClose={() => setSynopsisOpen(false)} />}</DialogPresence>
      <DialogPresence>{adding && (
        <AddTrackingDialog
          preferences={preferences}
          result={enrichedResult}
          submitDisabled={loading?.actions}
          // The catalog page of a work in the library moves to the library's own, so going back must not land on it.
          onAdded={(entry) => onOpenDetail(entry.id, entry, true)}
          onClose={() => setAdding(false)}
        />
      )}</DialogPresence>
      <DialogPresence>{addingToList && (
        <AddToListDialog
          target={{ kind: "catalog", result: enrichedResult }}
          onClose={() => setAddingToList(false)}
        />
      )}</DialogPresence>
    </section>
  );
}
