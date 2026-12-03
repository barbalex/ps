# Configurazione

_Ultimo aggiornamento: 8 maggio 2026_

---

## Perché?

- [apflora.ch](https://apflora.ch) è [sviluppato dal 2005](https://apflora.ch/Dokumentation/geschichte) e dimostra l'utilità di un tale strumento. Alcuni esperti di protezione della natura coinvolti hanno desiderato poterlo usare anche in altri progetti
- Non esiste una soluzione «universale» per i progetti di protezione della natura: la maggior parte dei progetti non potrebbe/dovrebbe usare apflora.ch senza modifiche
- Pochissime istituzioni pubbliche o studi ecologici possono o vogliono permettersi lo sviluppo di un prodotto su misura come https://apflora.ch, https://vermehrung.ch o https://arteigenschaften.ch

## Cosa?

Per questo arten-fördern.app è altamente configurabile:

- Denominazione libera dei sottoprogetti (p.es. come 'specie' o 'biotopi')
- Scelta di unità predefinite (da liste definite autonomamente, vedi sotto)
- Scelta delle funzionalità utilizzate e del loro modo di visualizzazione
- Scelta del numero di livelli per i luoghi (1 o 2)
- Denominazione libera dei livelli dei luoghi
- In ogni livello di luogo, le etichette possono combinare campi standard, campi personalizzati e separatori. Ogni vista di controlli o misure può definire le proprie etichette; le regole esistenti appaiono nell'editor. Svuotare il modello di un luogo usa l'ID; svuotare quello di una vista usa l'anno.
- Modificare il modello dei luoghi ricalcola le etichette esistenti e sincronizza i luoghi modificati sui dispositivi. In un progetto grande questo può richiedere lavoro e traffico di dati. Pianificare la configurazione all'inizio e coordinare le modifiche successive con le persone coinvolte.
- Scelta delle funzionalità utilizzate per ogni livello di luogo (misure, controlli, rapporti ecc.)
- Possibilità di aggiungere campi personalizzati in molte tabelle
  - Aggiungere **Istruzioni per il campo** in testo semplice. In **Mostra come seguito del campo**, scegliere un altro campo del modulo e indicare se deve avere una risposta, essere senza risposta o avere un valore specifico. Per un elenco inserire il codice; per una selezione multipla basta un codice corrispondente. **No** e zero sono risposte. Rimuovere il campo di riferimento per mostrare sempre la domanda. Nascondere un campo non cancella la risposta. I filtri e l’editor mostrano tutti i campi.
  - Per un campo booleano, scegliere **boolean-buttons** per distinguere **No** da **Non valutato**. Nei nuovi record il campo è inizialmente non valutato. Nel filtro, **Non valutato** trova le risposte mancanti e **Tutti** rimuove la restrizione. Per ulteriori stati usare un elenco di codici.
  - Per i campi di inserimento interi o decimali si possono impostare unità, minimo, massimo e passo. Sono tutti facoltativi. Gli estremi sono inclusi. Il passo parte dal minimo, oppure da zero se il minimo non è impostato. Ad esempio, un minimo di 0,5 e un passo di 1 consentono 0,5, 1,5, 2,5 e così via. L’unità viene solo visualizzata. La modifica delle impostazioni non cambia i dati esistenti.
  - Per scegliere un solo valore da un elenco lungo, usare **options-many**. Digitare parte dell’etichetta o del codice, poi selezionare un risultato. La sola ricerca non modifica il valore salvato.
  - Per selezionare più valori da un elenco scegliere **multiselect-few** (caselle di controllo) o **multiselect-many** (ricerca). L’elenco deve corrispondere al tipo di campo: testo, intero o decimale (elenco numerico). Entrambi salvano lo stesso array di codici. Il filtro cerca almeno un valore; per richiederli tutti attivare **Richiedi tutti i valori selezionati**. Le esportazioni di geometrie includono i codici e una colonna `_label` nello stesso ordine.
  - Nei campi Markdown selezionare il testo e usare la barra per titoli, grassetto, corsivo, elenchi o link. Sugli schermi stretti aprire **Altri formati**. Ctrl (Mac: ⌘) + B, I o K applica il grassetto, il corsivo o inserisce un link.
  - Scegliere **text → rich-text** per vedere la formattazione mentre si scrive. La barra offre titoli, grassetto, corsivo, elenchi, link, annulla e ripristina. Incollando si mantiene la formattazione supportata. Le note sono salvate in Markdown anche offline e stampate con la loro formattazione.
  - Scegliere **text → markdown** per modificare direttamente il sorgente Markdown, anche per le tabelle. **Anteprima** mostra il risultato formattato.
- Definizione e importazione libere di tassonomie
- Definizione e importazione libere di liste
- Selezione di grafici predefiniti, possibilità di creare i propri
- Possibilità di creare rapporti personalizzati a livello di progetto e sottoprogetto, con integrazione dei grafici
- Possibilità di importare osservazioni da qualsiasi fonte
- Integrazione di diverse fonti per livelli mappa (WMS, WFS, importazioni...)
  - Per geometrie suddivise, selezionare insieme i file, spuntare i livelli desiderati e scegliere il campo UUID di ogni livello (non necessario per un singolo oggetto). L’aggiunta o la sostituzione avviene una sola volta per oggetto su tutti i livelli selezionati. In caso di errore non viene modificato nulla.
  - **Esporta geometrie** nella lista di luoghi, azioni o controlli esporta gli oggetti visualizzati con geometria in WGS84. Scegliere GeoPackage, GeoJSON, CSV (WKT) o KML. Ogni oggetto conserva UUID e attributi. I codici delle liste hanno anche una colonna `_label` se disponibile. I campi personalizzati usano `data_<chiave>`; in caso di conflitto viene aggiunto un suffisso numerico. Per reimportare le geometrie scegliere la colonna UUID originale. Gli altri attributi non vengono modificati.
  - Per condividere un file GIS, scegliere il tipo **Upload** per un livello vettoriale del progetto. Formati: GeoPackage, Shapefile in ZIP (con i file associati), GeoJSON, KML/KMZ, GPX, CSV e File Geodatabase in ZIP. Scegliere il livello e, per CSV, le colonne X e Y. Verificare il codice EPSG di origine quando richiesto; le coordinate vengono convertite in WGS84.
  - Per progetti, luoghi, azioni e controlli, scegliere **Importa geometrie** nel menu geometria dell’oggetto o (tranne per i progetti) nell’intestazione della lista. I formati e le opzioni di proiezione sono gli stessi. Per una lista scegliere il campo UUID degli oggetti visualizzati; per un solo oggetto non occorre un ID. Le geometrie vengono aggiunte per impostazione predefinita. La sostituzione riguarda solo gli oggetti corrispondenti. Sono necessari una connessione e i permessi di scrittura; per i progetti servono poligoni e il ruolo di progettista o proprietario. Un errore annulla l’intera importazione. Le geometrie delle osservazioni restano derivate dai dati di origine.
  - L’importazione richiede una connessione e permessi di scrittura nel progetto. L’aggiunta conserva gli oggetti esistenti; la sostituzione li elimina solo se l’importazione riesce. Dopo la sincronizzazione il livello si può attivare, stilizzare e interrogare anche offline. Limiti: 64 MiB per file, 256 MiB per archivio decompresso.
- Scelta libera del sistema di riferimento di coordinate, possibilità di definire il proprio
  - Il globo accanto a «Mostra il centro della mappa» permette di scegliere tra WGS84 e i sistemi configurati nel progetto. In modalità progettazione la scelta modifica il valore predefinito del progetto; altrimenti vale solo per il tuo account su questo dispositivo.
- Selezione di controlli qualità predefiniti, possibilità di creare i propri
- Selezione di esportazioni predefinite, possibilità di creare le proprie
- Disponibile in 4 lingue: tedesco, francese, italiano, inglese

## Come?

Devi riflettere fin dall'inizio su come organizzare al meglio il tuo progetto e su come utilizzare arten-fördern.app per farlo.

Per questo hai tre opzioni:

### 1 «Mi lancio e mi preoccupo della configurazione quando sarà necessario»

Mi fa piacere se sottoscrivi un abbonamento per farlo. Ma è probabile che le cose avrebbero potuto andare molto meglio per voi. Le modifiche di configurazione a posteriori possono essere molto dispendiose in termini di tempo e riguardare tutte le persone coinvolte.

Se un progetto ha successo, si sviluppa nel corso degli anni. Adattamenti ed estensioni successivi sono quindi raramente evitabili anche con una buona preparazione. Ma possono essere minimizzati.

### 2 «Mi dedico del tempo all'inizio e configuro da solo»

Buona idea. Dimmi per favore cosa dovrei documentare meglio, e cosa manca o dovrebbe funzionare diversamente per il tuo progetto.

### 3 «Mi dedico del tempo all'inizio e mi faccio supportare»

Oggi sviluppo software, ma [capisco anche qualcosa di protezione della natura](https://gabriel-software.ch/kontakt). Se ragiono insieme a te, puoi probabilmente ridurre il tuo impegno — e la probabilità o l'entità di modifiche successive.

Il tuo progetto e la sua configurazione ottimale in arten-fördern.app mi interessano. Sarei quindi felice di aiutare a pianificare fin dall'inizio gratuitamente o a tariffe modeste, e di contabilizzare lo sforzo come formazione continua, networking e marketing.
