# Configurazione

_Ultimo aggiornamento: 3 dicembre 2026_

---

## Perché?

- [apflora.ch](https://apflora.ch) è [sviluppato dal 2005](https://apflora.ch/Dokumentation/geschichte) e dimostra l'utilità di un tale strumento. Alcuni esperti di protezione della natura coinvolti hanno desiderato poterlo usare anche in altri progetti
- Non esiste una soluzione «universale» per i progetti di protezione della natura: la maggior parte dei progetti non potrebbe/dovrebbe usare apflora.ch senza modifiche
- Pochissime istituzioni pubbliche o studi ecologici possono o vogliono permettersi lo sviluppo di un prodotto su misura come https://apflora.ch, https://vermehrung.ch o https://arteigenschaften.ch

Organizzazioni diverse possono quindi usare la stessa applicazione con progetti configurati diversamente. Le basi comuni — archiviazione dei dati, permessi di accesso, sincronizzazione e sviluppo — non devono essere create e mantenute separatamente per ogni progetto.

## Chi configura un progetto?

Devi avere il [ruolo](/docs/user-roles) **Designer** o **Proprietario** nel progetto. Attiva la modalità progettazione con il pulsante a matita del progetto. Le modifiche a campi, viste e moduli valgono per il progetto e i suoi collaboratori, non solo per la tua visualizzazione.

## Cosa?

Le seguenti possibilità sono disponibili oggi.

### Struttura e modo di lavorare

- Denominazione libera dei sottoprogetti (p.es. come 'specie' o 'biotopi')
- Scelta delle funzionalità utilizzate e del loro modo di visualizzazione
- Scelta del numero di livelli per i luoghi (1 o 2)
- Denominazione libera dei livelli dei luoghi
- In ogni livello di luogo, le etichette possono combinare campi standard, campi personalizzati e separatori. Ogni vista di controlli o misure può definire le proprie etichette; le regole esistenti appaiono nell'editor. Svuotare il modello di un luogo usa l'ID; svuotare quello di una vista usa l'anno.
- Modificare il modello dei luoghi ricalcola le etichette esistenti e sincronizza i luoghi modificati sui dispositivi. In un progetto grande questo può richiedere lavoro e traffico di dati. Pianificare la configurazione all'inizio e coordinare le modifiche successive con le persone coinvolte.
- Scelta delle funzionalità utilizzate per ogni livello di luogo (misure, controlli, rapporti ecc.)
- In **Ordine** nella configurazione del progetto, scegli come sono ordinati controlli, misure, rapporti, obiettivi e osservazioni nell’albero di navigazione e negli elenchi. Per impostazione predefinita, la voce più recente è in alto. Scegli campi con una direzione, ad esempio la data decrescente. Le osservazioni sono ordinate per etichetta, che inizia con la data, o per uno dei loro campi. Lo stesso ordine vale quando si passa da una scheda all’altra. Una vista di controlli o di misure può avere un ordine proprio; senza, segue il progetto. I progetti importati da apflora mantengono l’ordine di apflora.ch.
- Viste nominate delle tabelle di controlli e misure: selezionare i record con un filtro e/o i campi personalizzati con un gruppo di campi. Ad esempio, mostrare separatamente i controlli dei volontari e quelli professionali. I gruppi di campi permettono anche moduli separati su un sottoprogetto o un luogo, ad esempio per descrivere un habitat.
- Lavorare principalmente con l’albero di navigazione, la mappa o entrambi. È una scelta del modo di lavorare, non un tipo di progetto distinto.

Una vista mostra record esistenti; non crea una copia separata dei dati. Le viste e i campi nascosti non sono controlli di accesso. I [ruoli](/docs/user-roles) stabiliscono chi può leggere o modificare i dati.

### Campi e moduli

- Possibilità di aggiungere campi personalizzati in molte tabelle
  - Aggiungere **Istruzioni per il campo** in testo semplice. In **Mostra come seguito del campo**, scegliere un altro campo del modulo e indicare se deve avere una risposta, essere senza risposta o avere un valore specifico. Per un elenco inserire il codice; per una selezione multipla basta un codice corrispondente. **No** e zero sono risposte. Rimuovere il campo di riferimento per mostrare sempre la domanda. Nascondere un campo non cancella la risposta. I filtri e l’editor mostrano tutti i campi.
  - Per un campo booleano, scegliere **boolean-buttons** per distinguere **No** da **Non valutato**. Nei nuovi record il campo è inizialmente non valutato. Nel filtro, **Non valutato** trova le risposte mancanti e **Tutti** rimuove la restrizione. Per ulteriori stati usare un elenco di codici.
  - Per i campi di inserimento interi o decimali si possono impostare unità, minimo, massimo e passo. Sono tutti facoltativi. Gli estremi sono inclusi. Il passo parte dal minimo, oppure da zero se il minimo non è impostato. Ad esempio, un minimo di 0,5 e un passo di 1 consentono 0,5, 1,5, 2,5 e così via. L’unità viene solo visualizzata. La modifica delle impostazioni non cambia i dati esistenti.
  - Per scegliere un solo valore da un elenco lungo, usare **options-many**. Digitare parte dell’etichetta o del codice, poi selezionare un risultato. La sola ricerca non modifica il valore salvato.
  - Per selezionare più valori da un elenco scegliere **multiselect-few** (caselle di controllo) o **multiselect-many** (ricerca). L’elenco deve corrispondere al tipo di campo: testo, intero o decimale (elenco numerico). Entrambi salvano lo stesso array di codici. Il filtro cerca almeno un valore; per richiederli tutti attivare **Richiedi tutti i valori selezionati**. Le esportazioni di geometrie includono i codici e una colonna `_label` nello stesso ordine.
  - Nei campi Markdown selezionare il testo e usare la barra per titoli, grassetto, corsivo, elenchi o link. Sugli schermi stretti aprire **Altri formati**. Ctrl (Mac: ⌘) + B, I o K applica il grassetto, il corsivo o inserisce un link.
  - Scegliere **text → rich-text** per vedere la formattazione mentre si scrive. La barra offre titoli, grassetto, corsivo, elenchi, link, annulla e ripristina. Incollando si mantiene la formattazione supportata. Le note sono salvate in Markdown anche offline e stampate con la loro formattazione.
  - Scegliere **text → markdown** per modificare direttamente il sorgente Markdown, anche per le tabelle. **Anteprima** mostra il risultato formattato.
- Usare i moduli generati automaticamente oppure creare un proprio layout. In modalità progettazione, scegliere **Progettare il modulo** su un modulo di progetto che lo supporta. Disporre i campi standard disponibili e quelli personalizzati in griglie, con titoli, immagini, spazi e interruzioni di pagina. Un modello vale per una tabella o una vista specifica nel progetto e può essere stampato. **Modulo personalizzato** alterna il modulo progettato e quello automatico per tutti; disattivarlo non cancella i dati inseriti.

### Liste, tassonomie e risultati

- Definizione e importazione libere di tassonomie
- Definizione e importazione libere di liste
- Scelta di unità predefinite da liste definite autonomamente
- Selezione di grafici predefiniti, possibilità di creare i propri
- Possibilità di creare rapporti personalizzati a livello di progetto e sottoprogetto, con integrazione dei grafici
- Selezione di [controlli di qualità](/docs/quality-controls) ed [esportazioni](/docs/exports) predefiniti, possibilità di crearne di propri. Scrivere query personalizzate richiede conoscenze SQL. I controlli segnalano dati sospetti; la [validazione](/docs/validation) facoltativa registra una decisione di verifica. Nessuna delle due blocca l’inserimento dei dati.
- Nell’intestazione del progetto, **Configura la validazione** permette a designer, proprietari e membri incaricati di scegliere tabelle o viste per livello di luogo e, separatamente, le osservazioni del progetto. Inizialmente non è attivo nulla.
- Disponibile in 4 lingue: tedesco, francese, italiano, inglese

### Mappe e scambio di dati

In **Livelli → Modello di mappa**, chi progetta può salvare in modalità progettazione la mappa attuale come vista iniziale del progetto. Il modello conserva lo sfondo, i livelli visibili e il loro ordine, i filtri per sottoprogetto e per area di progetto e l’estensione geografica. Gli stili dei livelli restano quelli del progetto. I nuovi membri ricevono il modello in vigore quando vengono aggiunti; salvare una nuova versione non reimposta le viste esistenti. Ogni membro può scegliere **Applica il modello del progetto** online e confermare per sostituire la propria vista con l’ultima versione. I diritti di accesso non cambiano.

- Possibilità di importare osservazioni da qualsiasi fonte
- Integrazione di diverse fonti per livelli mappa (WMS, WFS, importazioni...)
  - Per geometrie suddivise, selezionare insieme i file, spuntare i livelli desiderati e scegliere il campo UUID di ogni livello (non necessario per un singolo oggetto). L’aggiunta o la sostituzione avviene una sola volta per oggetto su tutti i livelli selezionati. In caso di errore non viene modificato nulla.
  - Aprire un progetto, un sottoprogetto o un luogo e scegliere **Importa o esporta le geometrie delle tabelle figlie** nell’intestazione della lista o del formulario. Scegliere una tabella o una vista abilitata per il livello desiderato. Un progetto comprende tutti i suoi sottoprogetti, un sottoprogetto tutti i suoi luoghi. Un luogo di livello 1 comprende le proprie azioni e i propri controlli, i luoghi figli e le relative azioni e controlli. Al livello 2 sono disponibili solo le azioni e i controlli del luogo. Entrambe le operazioni includono tutti gli oggetti accessibili corrispondenti. Si applica il filtro salvato della vista, non i filtri temporanei della lista o della mappa. Le osservazioni sono escluse.
  - **Esporta geometrie** scarica gli oggetti corrispondenti con geometria in WGS84. Scegliere GeoPackage, GeoJSON, CSV (WKT) o KML. Ogni oggetto conserva UUID e attributi. I codici delle liste hanno anche una colonna `_label` se disponibile. I campi personalizzati usano `data_<chiave>`; in caso di conflitto viene aggiunto un suffisso numerico. Per reimportare le geometrie scegliere la colonna UUID originale. Gli altri attributi non vengono modificati.
  - Per condividere un file GIS, scegliere il tipo **Upload** per un livello vettoriale del progetto. Formati: GeoPackage, Shapefile in ZIP (con i file associati), GeoJSON, KML/KMZ, GPX, CSV e File Geodatabase in ZIP. Scegliere il livello e, per CSV, le colonne X e Y. Verificare il codice EPSG di origine quando richiesto; le coordinate vengono convertite in WGS84.
  - Per un solo progetto, luogo, azione o controllo, scegliere **Importa geometrie** nel menu geometria dell’oggetto: non occorre un ID. Per un’importazione in blocco ogni UUID deve corrispondere a un oggetto nell’ambito scelto, anche se non ha ancora una geometria. I formati e le opzioni di proiezione sono gli stessi. Le geometrie vengono aggiunte per impostazione predefinita. La sostituzione riguarda solo gli oggetti corrispondenti. Sono necessari una connessione e i permessi di scrittura; per i progetti servono poligoni e il ruolo di progettista o proprietario. Un errore annulla l’intera importazione.
  - L’importazione richiede una connessione e permessi di scrittura nel progetto. L’aggiunta conserva gli oggetti esistenti; la sostituzione li elimina solo se l’importazione riesce. Dopo la sincronizzazione il livello si può attivare, stilizzare e interrogare anche offline. Limiti: 64 MiB per file, 256 MiB per archivio decompresso.
- Scelta libera del sistema di riferimento di coordinate, possibilità di definire il proprio
  - Il globo accanto a «Mostra il centro della mappa» permette di scegliere tra WGS84 e i sistemi configurati nel progetto. In modalità progettazione la scelta modifica il valore predefinito del progetto; altrimenti vale solo per il tuo account su questo dispositivo.

## Quando la configurazione non basta

La configurazione ha dei limiti. Esigenze come le seguenti possono richiedere sviluppo anziché un’altra impostazione:

- Uno strumento di inserimento specializzato, un rilievo sul campo in più passaggi o un modulo non realizzabile con i componenti di layout esistenti
- Un metodo di valutazione specifico di un’organizzazione o calcoli che coinvolgono più record
- Un processo obbligatorio di invio e approvazione, con notifiche o passaggi che bloccano il lavoro successivo
- Scambio automatico di dati con il sistema di un’altra organizzazione

L’approccio proposto è verificare prima la configurazione esistente, poi aggiungere funzionalità riutilizzabili all’applicazione comune se possono servire anche ad altri progetti. Un comportamento davvero specifico di un progetto potrebbe essere realizzato con una piccola estensione di codice, mantenendo il modello dei dati, i permessi e la sincronizzazione comuni.

**Le estensioni di codice specifiche di un progetto sono attualmente una proposta, non una funzione che i designer possono attivare o caricare.** Ambito, costi e manutenzione andrebbero concordati. Modificare un solo modulo non richiede di per sé una copia dell’intera applicazione o un nuovo server.

La gestione separata è un’altra questione: requisiti sul luogo di archiviazione dei dati, un’infrastruttura propria o date di aggiornamento indipendenti possono giustificarla. Vanno discussi prima dell’avvio del progetto, indipendentemente dalla progettazione dei moduli.

## Come?

Devi riflettere fin dall'inizio su come organizzare al meglio il tuo progetto e su come utilizzare arten-fördern.app per farlo.

Inizia con pochi record rappresentativi:

1. Definire la gerarchia, i livelli dei luoghi e le tabelle subordinate necessarie.
2. Concordare campi, liste, viste, etichette e layout dei moduli.
3. Provare l’inserimento con i futuri collaboratori, anche su un telefono e [offline](/docs/offline), e verificare i loro ruoli.
4. Verificare che grafici, rapporti, controlli di qualità ed esportazioni diano i risultati necessari prima di importare grandi quantità di dati.
5. Coordinare le riprogettazioni successive: provare prima le modifiche su un piccolo esempio ed [esportare il progetto esistente](/docs/exports) prima di cambiamenti importanti. Le modifiche possono influire sui dati, sui risultati e sulla prossima sincronizzazione di ogni collaboratore.

Per questo hai tre opzioni:

### 1 «Mi lancio e mi preoccupo della configurazione quando sarà necessario»

Mi fa piacere se sottoscrivi un abbonamento per farlo. Ma è probabile che le cose avrebbero potuto andare molto meglio per voi. Le modifiche di configurazione a posteriori possono essere molto dispendiose in termini di tempo e riguardare tutte le persone coinvolte.

Se un progetto ha successo, si sviluppa nel corso degli anni. Adattamenti ed estensioni successivi sono quindi raramente evitabili anche con una buona preparazione. Ma possono essere minimizzati.

### 2 «Mi dedico del tempo all'inizio e configuro da solo»

Buona idea. Dimmi per favore cosa dovrei documentare meglio, e cosa manca o dovrebbe funzionare diversamente per il tuo progetto.

### 3 «Mi dedico del tempo all'inizio e mi faccio supportare»

Oggi sviluppo software, ma [capisco anche qualcosa di protezione della natura](https://gabriel-software.ch/kontakt). Se ragiono insieme a te, puoi probabilmente ridurre il tuo impegno — e la probabilità o l'entità di modifiche successive.

Il tuo progetto e la sua configurazione ottimale in arten-fördern.app mi interessano. Sarei quindi felice di aiutare a pianificare fin dall'inizio gratuitamente o a tariffe modeste, e di contabilizzare lo sforzo come formazione continua, networking e marketing.
