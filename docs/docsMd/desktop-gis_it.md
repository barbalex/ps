# Modificare le geometrie con il proprio GIS

_Ultimo aggiornamento: 21 dicembre 2026_

---

Il **PS GIS companion** mantiene una copia dei tuoi dati di promote-species.app sul tuo computer, come database PostGIS, tenuto sincronizzato. QGIS o un altro SIG si collega a questo database. Così modifichi le geometrie dei tuoi luoghi, controlli e azioni direttamente nel SIG, con i tuoi ruoli e i tuoi permessi. Il compagno invia ogni modifica a promote-species.app.

Il programma esiste per Windows, macOS e Linux. Non richiede né un container né un server di database.

## Scaricare

| Sistema                                    | File                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Windows (x64)                              | [ps-gis-companion-win-x64.exe](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-win-x64.exe)           |
| macOS su Apple Silicon, da macOS 13 in poi | [ps-gis-companion-mac-arm64.dmg](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-mac-arm64.dmg)       |
| Debian e Ubuntu (x64)                      | [ps-gis-companion-linux-amd64.deb](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-amd64.deb)   |
| Fedora e openSUSE (x64)                    | [ps-gis-companion-linux-x86_64.rpm](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-x86_64.rpm) |

I link portano sempre alla versione attuale. Non c'è un programma di installazione per i Mac con processore Intel. Le versioni precedenti e le somme di controllo di tutti i file (`SHA256SUMS`) si trovano sulla [pagina delle release](https://github.com/barbalex/ps/releases).

La [politica di firma del codice](/docs/code-signing-policy) dice di più sulla firma.

Quando è disponibile una nuova versione, il compagno ti avvisa in fondo alla finestra e mostra il link per scaricarla.

## Installare

- **Windows:** Avvia il programma di installazione. Installa il compagno per il tuo account utente, senza diritti di amministratore. Finché il compagno non è firmato, Windows avverte (SmartScreen): sotto **Altre informazioni** puoi eseguirlo comunque.
- **macOS:** Apri l'immagine del disco e trascina «PS GIS companion» nella cartella Applicazioni. Dalla versione 0.1.12 il programma di installazione è firmato e notarizzato da Apple, e macOS apre il compagno senza avvisi. Le versioni precedenti non sono firmate: per quelle, macOS rifiuta la prima apertura; nelle Impostazioni, sotto **Privacy e sicurezza**, puoi scegliere **Apri comunque**. macOS può chiedere la password del tuo portachiavi quando il compagno vi deposita il tuo accesso.
- **Linux:** Installa il deb (Debian, Ubuntu) o l'rpm (Fedora, openSUSE). Chiedono entrambi una volta la password dell'amministratore, perché il loro script di installazione prepara la sandbox di Chromium. Poi avvii «PS GIS companion» dal menu delle applicazioni.

## Accedere

1. Avvia il compagno. Scegli **Accedi** nella sua finestra.
2. Il browser apre promote-species.app: accedi lì e autorizza il compagno.
3. Il compagno scarica i tuoi dati. La sua finestra dice a che punto è — **Sincronizzazione — 3 passi su 7** — e, quando la copia è aggiornata: **Aggiornato**.

Quanto dura il primo download dipende dalla quantità dei tuoi dati. Da quel momento il compagno tiene la copia aggiornata.

L'accesso resta su questo computer, dove il sistema ha un posto sicuro per lui. Nelle impostazioni di promote-species.app vedi i compagni del tuo account e puoi porre fine al loro accesso.

**Avvia con il computer:** Sotto i pulsanti della finestra puoi attivare che il compagno si avvii a ogni accesso e si sincronizzi in background. La sua finestra resta chiusa; la apri dall'icona del compagno.

Il compagno scarica tutti i progetti a cui i tuoi ruoli utente ti consentono di accedere. Quali sottoprogetti di un progetto il tuo GIS offre lo decidi tu: nella finestra, sotto **Dati locali**, **Scegli i sottoprogetti…** sotto un progetto — in apflora, le specie con cui lavori. I layer degli altri sottoprogetti lasciano il GIS; i loro dati restano.

## Collegare QGIS

Al posto di una mappa ti serve un grafico per il rapporto annuale? Leggi [Analizzare i dati con lo strumento che preferisci](/docs/spreadsheet-analysis).

1. La finestra del compagno mostra sotto **Connessioni** i valori del database: host, porta, database, utente e password. **Copia stringa di connessione** li dà come un'unica stringa, per i programmi che li vogliono così.
2. In QGIS: **Layer ▸ Aggiungi Layer ▸ Aggiungi Layer PostGIS…**, poi **Nuovo**. Dai un nome, inserisci host, porta e database e, sotto **Autenticazione**, nella scheda **Base**, nome utente e password — con **Memorizza** spuntato per entrambi, altrimenti QGIS li chiede a ogni avvio. **Prova Connessione**, poi **OK**.
3. **Connetti**, apri lo schema `gis`, spunta i layer, **Aggiungi**.

La finestra del compagno mostra gli stessi passi sotto **In QGIS**, con ogni campo della finestra di connessione di QGIS, e nomina ogni layer del database con la sua chiave.

Per ogni progetto, sottoprogetto e livello di luogo, lo schema `gis` offre fino a tre layer per ciascuna categoria (luoghi, azioni e controlli): uno per i punti, uno per le linee e uno per i poligoni. Compaiono solo i tipi di geometria presenti nei dati. Le aree dei progetti sono elencate a parte. QGIS seleziona automaticamente la chiave di ogni layer; dove chiede una chiave primaria, è quella che la finestra del compagno indica accanto al layer.

Testato: QGIS 3.40. Non è stato possibile testare ArcGIS Pro per mancanza di licenze. Una [guida per testare ArcGIS Pro](https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md) ci porta in dieci passi (in inglese).

## Scambiare geometrie come file

Puoi lavorare anche nel tuo GIS senza collegarlo al compagno. In promote-species.app apri il progetto, sottoprogetto o luogo desiderato e scegli **Importa o esporta le geometrie delle tabelle figlie** nell’intestazione. Seleziona una tabella o vista abilitata ed esportala come **GeoPackage**. L’esportazione contiene gli oggetti corrispondenti che hanno già una geometria, insieme ai rispettivi UUID e attributi.

Apri il GeoPackage nel tuo GIS, modifica le geometrie ed esporta di nuovo il layer modificato come GeoPackage. Poi, in promote-species.app, scegli **Importa geometrie** per la stessa tabella o vista e carica il file. Conserva il campo UUID originale: associa ogni elemento all’oggetto corretto. L’importazione verifica che ogni UUID appartenga all’ambito scelto e aggiorna solo le geometrie, senza scrivere gli altri attributi. Servono una connessione Internet e i permessi di scrittura sugli oggetti interessati.

L’ambito scelto e l’eventuale filtro salvato di una vista si applicano sia all’esportazione sia all’importazione. I filtri temporanei della lista e della mappa non si applicano. I formati supportati e il comportamento di aggiunta o sostituzione sono descritti in [Mappe e scambio di dati](/docs/configuration).

## Cosa puoi modificare — e cosa no

- **Solo le geometrie.** Nel SIG modifichi la geometria di luoghi, azioni e controlli. Tutto il resto lo cambi in promote-species.app: creare ed eliminare righe, modificare altri campi. Una scrittura su un altro campo viene rifiutata dal database, che dice dove va fatta.
- **Cosa consentono i tuoi ruoli utente.** Ciò che puoi vedere e modificare in promote-species.app vale nello stesso modo nel database. Una modifica rifiutata dal server compare nella finestra sotto **Modifiche**, con le parole del server — per esempio quando il tuo ruolo non consente la modifica. Lì puoi scartarla.
- **Vince l’ultima modifica.** Se la stessa geometria viene modificata nel compagno e nell’app, viene conservata la modifica che arriva per ultima al server.
- **Una copia resta finché non la rimuovi.** Il compagno rimuove automaticamente i dati eliminati in promote-species.app o non più accessibili perché i tuoi ruoli utente sono stati limitati. Un computer spento conserva il suo stato fino alla sincronizzazione successiva. La copia su questo computer la rimuovi nella finestra, sotto **Dati locali**; le modifiche che attendono ancora puoi prima conservarle in un file.

## Quando non funziona

- **Aggiornamento necessario** compare in rosso nella finestra: il compagno e il server non sono allo stesso punto. Scarica la versione attuale e installala sopra la vecchia. Le modifiche ai dati non ancora sincronizzate vengono conservate.
- **QGIS non si collega:** Il compagno è in esecuzione — **Aggiornato**, **In aggiornamento** o **In pausa**? Da fermo, il database non è raggiungibile. Verifica che la porta e la password corrispondano ai valori mostrati nella finestra del compagno.
- **Il compagno non si avvia perché un altro usa la stessa directory dei dati:** la finestra lo dice e si riavvia da solo appena è libera.
- **Diagnostica per l'assistenza:** In fondo alla finestra, **Copia la diagnostica per l'assistenza** copia negli appunti un rapporto: le versioni, lo stato della sincronizzazione e la fine del log. Non contiene alcun token, alcuna geometria e alcuna riga dei tuoi dati.
- Altrimenti: [Feedback e problemi](/docs/issues).

## Cosa è testato

Testato: il compagno con QGIS 3.40 su Linux. A mano è stato verificato su Linux e macOS; su Windows è stato verificato l'accesso. Non verificati con un SIG: Windows e ArcGIS Pro.
