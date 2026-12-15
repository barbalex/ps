import { Link } from '@tanstack/react-router'
import { FormattedMessage, useIntl } from 'react-intl'

import { useMarkBootDone } from '../modules/bootDone.ts'
import styles from './index.module.css'

const br = <br />

export const Home = () => {
  useMarkBootDone()
  const intl = useIntl()

  return (
    <div className={styles.container}>
      <picture>
        <source
          srcSet="puls_700.avif 700w, puls_1000.avif 1000w, puls_1400.avif 1400w, puls_1550.avif 1550w"
          type="image/avif"
        />
        <img
          src="puls_700.avif"
          srcSet="puls_700.avif 700w, puls_1000.avif 1000w, puls_1400.avif 1400w, puls_1550.avif 1550w"
          sizes="100vw"
          fetchPriority="high"
          alt={intl.formatMessage({
            id: 'rxRJ6H',
            defaultMessage: 'Pulsatilla',
          })}
          className={styles.img}
        />
      </picture>
      <div className={styles.scrollContainer}>
        <h2 className={styles.pageTitle}>
          <FormattedMessage
            id="HomeWasIstDasText"
            defaultMessage="Naturschutz­fachleute fördern bedrohte Arten und Lebensräume"
          />
        </h2>
        <div className={styles.cardContainer}>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="h5g7Kk"
                defaultMessage="Orte"
              />
            </h3>
            <FormattedMessage
              id="lOK5dy"
              defaultMessage="Arten in Populationen gliedern, fakultativ in Teil-Populationen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="3srcwg"
                defaultMessage="Ziele"
              />
            </h3>
            <FormattedMessage
              id="1yf63B"
              defaultMessage="...beschreiben die gewünschte Entwicklung der (Teil-)Populationen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="sY7iHm"
                defaultMessage="Art-Verantwortliche Fachpersonen"
              />
            </h3>
            <FormattedMessage
              id="BNlEeN"
              defaultMessage="...beschreiben (Teil-)Populationen, organisieren Kontrollen und Massnahmen, analysieren und berichten."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="eJfllL"
                defaultMessage="Massnahmen"
              />
            </h3>
            <FormattedMessage
              id="HjZkRK"
              defaultMessage="...verbessern den Zustand von (Teil-)Populationen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="oPMDm+"
                defaultMessage="Kontrollen"
              />
            </h3>
            <FormattedMessage
              id="VncgQ7"
              defaultMessage="...erfassen den Zustand von (Teil-)Populationen und die Wirkung von Massnahmen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="L7Xr8Z"
                defaultMessage="Beobachtungen Dritter"
              />
            </h3>
            <FormattedMessage
              id="sST5WH"
              defaultMessage="...importieren, prüfen und (Teil-)Populationen zuordnen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="CiJ0SG"
                defaultMessage="Berichte"
              />
            </h3>
            <FormattedMessage
              id="pPWZGx"
              defaultMessage="...beschreiben und beurteilen die Entwicklung, den Erfolg der Massnahmen und die Erreichung der Ziele."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="wO4TnJ"
                defaultMessage="Biotope fördern"
              />
            </h3>
            <FormattedMessage
              id="xP5UoK"
              defaultMessage="arten-fördern.app kann auch Biotope: beschreiben, Ziele definieren, Massnahmen und Kontrollen organisieren, Entwicklung analysieren und berichten."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="VP9dXS"
                defaultMessage="Einfaches Onboarding"
              />
            </h3>
            <FormattedMessage
              id="pTRYGx"
              defaultMessage="Vergib neuen Mitarbeitenden passende Rollen. Dazu brauchst du lediglich ihre E-Mail-Adresse. Schon kann diese Person ein Gratis-Konto eröffnen und arbeiten. {anleitung}"
              values={{
                anleitung: (
                  <Link
                    to="/docs/$docId"
                    params={{ docId: 'onboard-users' }}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="homeOnboardingGuide"
                      defaultMessage="Anleitung"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="Oy8x+u"
                defaultMessage="Bring your own device"
              />
            </h3>
            <FormattedMessage
              id="gjvJCk"
              defaultMessage="arten-fördern.app funktioniert auf jedem Betriebs­system: Windows, Mac­OS, Linux, Android, iOS..."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="bC0sCs"
                defaultMessage="Mobilfähig"
              />
            </h3>
            <FormattedMessage
              id="CHlBuE"
              defaultMessage="arten-fördern.app passt sich jeder Bildschirmgrösse an. Arbeite effizient auf Handy, Tablet oder Computer."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="pfBGqS"
                defaultMessage="Feldtauglich"
              />
            </h3>
            <FormattedMessage
              id="OW3d3V"
              defaultMessage="Du bist offline? Einfach {weiterArbeiten}. Wieder online, werden deine Daten synchronisiert."
              values={{
                weiterArbeiten: (
                  <Link
                    to={'/docs/offline' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="OW3d3V.weiterArbeiten"
                      defaultMessage="weiter arbeiten"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="iaro8o"
                defaultMessage="Teamwork"
              />
            </h3>
            <FormattedMessage
              id="04Jmk6"
              defaultMessage="Daten werden laufend synchronisiert. Mehrere Mitarbeitende können effizient gleichzeitig arbeiten."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="SLjrHl"
                defaultMessage="Zeitmaschine"
              />
            </h3>
            <FormattedMessage
              id="rEN8QI"
              defaultMessage="Haben mehrere Mitarbeitende aus versehen offline die gleichen Daten geändert? Das lässt sich einfach korrigieren. {duSiehst}, wer was wann geändert hat."
              values={{
                duSiehst: (
                  <Link
                    to={'/docs/histories' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="rEN8QI.duSiehst"
                      defaultMessage="Du siehst"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="homeValidationTitle"
                defaultMessage="Datenerfassung validieren"
              />
            </h3>
            <FormattedMessage
              id="homeValidationText"
              defaultMessage="Wähle, welche Orte, Kontrollen, Massnahmen und Beobachtungen validiert werden. Bestimme, wer validiert. Sieh, welche Datensätze zu validieren sind. Die Erfassung wird nie blockiert. {guide}"
              values={{
                guide: (
                  <Link
                    to="/docs/$docId"
                    params={{ docId: 'validation' }}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="homeValidationGuide"
                      defaultMessage="Anleitung"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="homeOwnGisTitle"
                defaultMessage="Geometrien mit dem eigenen GIS bearbeiten"
              />
            </h3>
            <FormattedMessage
              id="homeOwnGisText"
              defaultMessage="Bearbeite die Geometrien deiner Orte, Kontrollen und Massnahmen direkt in QGIS oder einem anderen GIS, mit deinen Rollen und Rechten. Die Daten liegen dazu als PostGIS-Datenbank auf deinem Computer, laufend synchronisiert. {anleitungUndDownload}"
              values={{
                anleitungUndDownload: (
                  <Link
                    to={'/docs/desktop-gis' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="homeOwnGisText.anleitungUndDownload"
                      defaultMessage="Anleitung und Download"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="homeAnalysisTitle"
                defaultMessage="Daten mit deinem Lieblingswerkzeug auswerten"
              />
            </h3>
            <FormattedMessage
              id="homeAnalysisText"
              defaultMessage="Wie viele Kontrollen gab es pro Jahr? Erstelle eigene Diagramme in Excel, Calc oder R. {guide}"
              values={{
                guide: (
                  <Link
                    to="/docs/$docId"
                    params={{ docId: 'spreadsheet-analysis' }}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="homeAnalysisGuide"
                      defaultMessage="Zur Anleitung für die Datenauswertung"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="homeWorkflowTitle"
                defaultMessage="Wähle deine bevorzugte Arbeitsweise"
              />
            </h3>
            <FormattedMessage
              id="homeWorkflowText"
              defaultMessage="Du kannst deine Daten im hierarchischen Baum durchsuchen und bearbeiten. Oder du erledigst beides direkt auf der Karte, ohne sie zu verlassen."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="H5/rUM"
                defaultMessage="Flexible Konfiguration"
              />
            </h3>
            <FormattedMessage
              id="2hj7nH"
              defaultMessage="Du kannst arten-fördern.app deinen eigenen Bedürfnissen {anpassen}. Vermisst du eine Funktion? {link}"
              values={{
                anpassen: (
                  <Link
                    to={'/docs/configuration' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="2hj7nH.anpassen"
                      defaultMessage="anpassen"
                    />
                  </Link>
                ),
                link: (
                  <Link
                    to={'/docs/issues' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="OogWmh"
                      defaultMessage="Ich bin interessiert!"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="VXoP2c"
                defaultMessage="Professionelle Konfiguration"
              />
            </h3>
            <FormattedMessage
              id="HsHmZy"
              defaultMessage="Ich helfe dir gerne bei der {erstKonfiguration}, damit dein Team möglichst effizient arbeitet. Profitiere von {link}."
              values={{
                erstKonfiguration: (
                  <Link
                    to={'/docs/configuration' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="HsHmZy.erstKonfiguration"
                      defaultMessage="Erst-Konfiguration"
                    />
                  </Link>
                ),
                link: (
                  <a
                    href="https://gabriel-software.ch/kontakt/"
                    target="_blank"
                  >
                    <FormattedMessage
                      id="YCQ66b"
                      defaultMessage="meiner Naturschutz- und Software-Erfahrung"
                    />
                  </a>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="6ddsDI"
                defaultMessage="Deine Daten gehören dir"
              />
            </h3>
            <FormattedMessage
              id="9LbkBJ"
              defaultMessage="Alle {deineDaten} werden auf dein Gerät synchronisiert. Du kannst sie jederzeit exportieren."
              values={{
                deineDaten: (
                  <Link
                    to={'/docs/privacy-policy' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="9LbkBJ.deineDaten"
                      defaultMessage="deine Daten"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="yubcwe"
                defaultMessage="Wer zahlt, befiehlt. Wer befiehlt, zahlt..."
              />
            </h3>
            <FormattedMessage
              id="9ZCq87"
              defaultMessage="Es {zahlt}, wer Projekte konfiguriert.{br}Testen und mitarbeiten ist gratis."
              values={{
                br,
                zahlt: (
                  <Link
                    to={'/docs/pricing' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="9ZCq87.zahlt"
                      defaultMessage="zahlt"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="Xd0J7Y"
                defaultMessage="Open Source"
              />
            </h3>
            <FormattedMessage
              id="yoo7JY"
              defaultMessage="Der Code ist {link}. Du kannst das Projekt jederzeit einsehen, mitgestalten, kopieren und selber weiter entwickeln (lassen)."
              values={{
                link: (
                  <a
                    href="/docs/open-source"
                    target="_blank"
                  >
                    <FormattedMessage
                      id="yoo7JY.offen"
                      defaultMessage="offen"
                    />
                  </a>
                ),
              }}
            />
            {/* the SignPath Foundation, which signs the Windows installer for
                free, asks for the policy on the home page — linked by its
                term (docs/docsMd/code-signing-policy_*.md), on a line of its
                own as the other cards' second sentences are */}
            <br />
            <FormattedMessage
              id="homeOpenSourceCodeSigningPolicy"
              defaultMessage="Wie die Installer signiert werden, steht in der {codeSigningPolicy}."
              values={{
                codeSigningPolicy: (
                  <a
                    href="/docs/code-signing-policy"
                    target="_blank"
                  >
                    <FormattedMessage
                      id="homeOpenSourceCodeSigningPolicy.codeSigningPolicy"
                      defaultMessage="Code-Signatur-Richtlinie"
                    />
                  </a>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="ZiBLs/"
                defaultMessage="Hier wird gebaut"
              />
            </h3>
            <FormattedMessage
              id="zq+cvN"
              defaultMessage="Diese App ist in Entwicklung. Noch steckt sie voller Fehler. Funktionen werden laufend ergänzt. Daten werden sporadisch gelöscht und neu erstellt."
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="9WEWTz"
                defaultMessage="Rückmeldungen erwünscht"
              />
            </h3>
            <FormattedMessage
              id="WrtHNX"
              defaultMessage="Du darfst gerne reinschauen, testen und mir deine Eindrücke und Wünsche {link}."
              values={{
                link: (
                  <Link
                    to={'/docs/issues' as '/docs'}
                    target="_blank"
                  >
                    <FormattedMessage
                      id="9KB+sP"
                      defaultMessage="mitteilen"
                    />
                  </Link>
                ),
              }}
            />
          </div>
          <div className={styles.card}>
            <h3 className={styles.cardTitle}>
              <FormattedMessage
                id="homeMoreInfoTitle"
                defaultMessage="Mehr Infos"
              />
            </h3>
            <FormattedMessage
              id="homeMoreInfoText"
              defaultMessage="...findest du in der {link}."
              values={{
                link: (
                  <Link
                    to="/docs"
                    target="_blank"
                  >
                    <FormattedMessage
                      id="navigationDocs"
                      defaultMessage="Dokumentation"
                    />
                  </Link>
                ),
              }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
