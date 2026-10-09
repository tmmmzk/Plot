import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { SettingsSection } from "../../components/ui";

const APP_VERSION = import.meta.env.VITE_APP_VERSION?.trim() || "development";

export function InfoSettings() {
  const versionLabel = APP_VERSION === "development" ? "개발 빌드" : `버전 ${APP_VERSION}`;
  return (
    <div className="settingsTabPanel aboutSettings">
      <SettingsSection className="aboutIntro">
        <div>
          <h2>Plot</h2>
          <p>개인 미디어 기록을 관리하는 오픈소스 미디어 트래커입니다.</p>
          <span>
            GNU AGPL v3.0에 따라 배포됩니다.{" "}
            <a className="settingsHelpLink" href="https://github.com/tmmmzk/Plot" rel="noreferrer" target="_blank">
              소스 코드
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          </span>
          <span>{versionLabel}</span>
        </div>
      </SettingsSection>
      <SettingsSection title="데이터 제공자">
        <div className="aboutCredits">
          <a href="https://www.themoviedb.org" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <img className="aboutCreditLogoTmdb" alt="The Movie Database" src="/assets/logo-tmdb.svg" />
            </span>
            <span className="aboutCreditCopy">
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </span>
          </a>
          <a href="https://www.igdb.com" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <img className="aboutCreditLogoIgdb" alt="IGDB" src="/assets/logo-igdb.svg" />
            </span>
            <span className="aboutCreditCopy">Game metadata and images powered by IGDB.com</span>
          </a>
          <a href="https://anilist.co" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <img className="aboutCreditLogoAnilist" alt="AniList" src="/assets/logo-anilist.svg" />
            </span>
            <span className="aboutCreditCopy">
              This product uses the AniList API but is not affiliated with, endorsed by, or sponsored by AniList.
            </span>
          </a>
          <a href="https://openlibrary.org" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <img className="aboutCreditLogoOpenLibrary" alt="Open Library" src="/assets/logo-open-library.svg" />
            </span>
            <span className="aboutCreditCopy">Data provided by Open Library (https://openlibrary.org)</span>
          </a>
          <a
            href="https://developers.kakao.com/docs/latest/ko/daum-search/dev-guide#search-book"
            rel="noreferrer"
            target="_blank"
          >
            <span className="aboutCreditLogo">
              <strong className="aboutCreditName">Kakao Books</strong>
            </span>
            <span className="aboutCreditCopy">도서 검색 결과와 메타데이터는 Kakao 검색 API를 통해 제공됩니다.</span>
          </a>
          <a href="https://developers.yes24.com/" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <strong className="aboutCreditName">YES24</strong>
            </span>
            <span className="aboutCreditCopy">도서 정보와 이미지는 YES24 Open API를 통해 제공됩니다.</span>
          </a>
          <a href="https://www.nl.go.kr/NL/contents/N31101010000.do" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <strong className="aboutCreditName">국립중앙도서관</strong>
            </span>
            <span className="aboutCreditCopy">도서 데이터는 국립중앙도서관 Open API를 통해 제공됩니다.</span>
          </a>
        </div>
      </SettingsSection>
      <SettingsSection title="오픈소스 라이선스">
        <div className="aboutCredits">
          <a href="/licenses/pretendard-OFL-1.1.txt" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <strong className="aboutCreditName">Pretendard</strong>
            </span>
            <span className="aboutCreditCopy">
              Copyright © 2021 Kil Hyung-jin. SIL Open Font License 1.1에 따라 제공됩니다.
            </span>
          </a>
          <a href="/licenses/pretendard-jp-OFL-1.1.txt" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <strong className="aboutCreditName">Pretendard JP</strong>
            </span>
            <span className="aboutCreditCopy">
              Copyright © 2021 Kil Hyung-jin. SIL Open Font License 1.1에 따라 제공됩니다.
            </span>
          </a>
          <a href="/licenses/font-awesome-free.txt" rel="noreferrer" target="_blank">
            <span className="aboutCreditLogo">
              <img className="aboutCreditLogoFontAwesome" alt="Font Awesome" src="/assets/logo-font-awesome.svg" />
            </span>
            <span className="aboutCreditCopy">
              Font Awesome Free SVG 아이콘은 CC BY 4.0, 관련 코드는 MIT License에 따라 제공됩니다.
            </span>
          </a>
        </div>
      </SettingsSection>
    </div>
  );
}
