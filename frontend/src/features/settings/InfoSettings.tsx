import { useT } from "../../i18n";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { SettingsSection } from "../../components/ui";
import settingsStyles from "./settings.module.css";

const APP_VERSION = import.meta.env.VITE_APP_VERSION?.trim() || "development";

export function InfoSettings() {
  const t = useT();
  const versionLabel = APP_VERSION === "development" ? t("settings.info.development") : t("settings.info.version", { version: APP_VERSION });
  return (
    <div className={settingsStyles.tabPanel}>
      <SettingsSection className={settingsStyles.aboutIntro}>
        <div>
          <h2>Plot</h2>
          <p>{t("settings.info.description")}</p>
          <span>
            {t("settings.info.license")}{" "}
            <a className={settingsStyles.helpLink} href="https://github.com/tmmmzk/Plot" rel="noreferrer" target="_blank">
              {t("settings.info.sourceCode")}<FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          </span>
          <span>{versionLabel}</span>
        </div>
      </SettingsSection>
      <SettingsSection title={t("settings.info.providers")}>
        <div className={settingsStyles.aboutCredits}>
          <a href="https://www.themoviedb.org" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoTmdb} alt="The Movie Database" src="/assets/logo-tmdb.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </span>
          </a>
          <a href="https://www.igdb.com" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoIgdb} alt="IGDB" src="/assets/logo-igdb.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>Game metadata and images powered by IGDB.com</span>
          </a>
          <a href="https://anilist.co" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoAnilist} alt="AniList" src="/assets/logo-anilist.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              This product uses the AniList API but is not affiliated with, endorsed by, or sponsored by AniList.
            </span>
          </a>
          <a href="https://myanimelist.net" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoMyanimelist} alt="MyAnimeList" src="/assets/logo-myanimelist.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              This product uses the MyAnimeList API but is not affiliated with, endorsed by, or sponsored by MyAnimeList.
            </span>
          </a>
          <a href="https://openlibrary.org" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoOpenLibrary} alt="Open Library" src="/assets/logo-open-library.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>Data provided by Open Library (https://openlibrary.org)</span>
          </a>
          <a
            href="https://developers.kakao.com/docs/latest/ko/daum-search/dev-guide#search-book"
            rel="noreferrer"
            target="_blank"
          >
            <span className={settingsStyles.aboutCreditLogo}>
              <strong className={settingsStyles.aboutCreditName}>Kakao Books</strong>
            </span>
            <span className={settingsStyles.aboutCreditCopy}>{t("settings.info.kakaoCredit")}</span>
          </a>
          <a href="https://developers.yes24.com/" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <strong className={settingsStyles.aboutCreditName}>YES24</strong>
            </span>
            <span className={settingsStyles.aboutCreditCopy}>{t("settings.info.yes24Credit")}</span>
          </a>
          <a href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <strong className={settingsStyles.aboutCreditName}>{t("media.providers.nationalLibraryKorea")}</strong>
            </span>
            <span className={settingsStyles.aboutCreditCopy}>{t("settings.info.nationalLibraryCredit")}</span>
          </a>
        </div>
      </SettingsSection>
      <SettingsSection title={t("settings.info.licenses")}>
        <div className={settingsStyles.aboutCredits}>
          <a href="/licenses/pretendard-OFL-1.1.txt" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <strong className={settingsStyles.aboutCreditName}>Pretendard</strong>
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              {t("settings.info.fontCredit")}
            </span>
          </a>
          <a href="/licenses/pretendard-jp-OFL-1.1.txt" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <strong className={settingsStyles.aboutCreditName}>Pretendard JP</strong>
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              {t("settings.info.fontCredit")}
            </span>
          </a>
          <a href="/licenses/font-awesome-free.txt" rel="noreferrer" target="_blank">
            <span className={settingsStyles.aboutCreditLogo}>
              <img className={settingsStyles.aboutCreditLogoFontAwesome} alt="Font Awesome" src="/assets/logo-font-awesome.svg" />
            </span>
            <span className={settingsStyles.aboutCreditCopy}>
              {t("settings.info.iconCredit")}
            </span>
          </a>
        </div>
      </SettingsSection>
    </div>
  );
}
