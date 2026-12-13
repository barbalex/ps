# Validazione

_Ultimo aggiornamento: 13 dicembre 2026_

La validazione può garantire che la qualità dei dati soddisfi le aspettative. È un contrassegno, non un blocco: anche un dato restituito resta visibile e può essere modificato offline e poi sincronizzato.

## Configurare la validazione

1. Negli utenti del progetto, apri la scheda del membro e attiva **Validatore o validatrice**. Solo i designer e i proprietari del progetto possono delegare questo compito. La persona può verificare i dati che ha già il diritto di leggere, anche i propri. Se una persona con il diritto di lettura diventa validatrice, può solo validare, non modificare il contenuto.
2. Scegli **Configura la validazione** nell’intestazione del progetto. Designer, proprietari e membri incaricati possono farlo anche fuori dalla modalità di progettazione. Alla prima nomina si apre la finestra se non è ancora stato configurato nulla. Chiuderla non attiva nulla. Rimuovere l’ultimo validatore non cancella le impostazioni né le verifiche in sospeso.
3. Per ogni livello di luogo, scegli luoghi, controlli, misure, rapporti di controllo o rapporti di misura, oppure singole viste già attive a quel livello. I rapporti si validano per intero: non hanno viste. Ad esempio, seleziona solo «Rilievi» al livello 2 per verificare soltanto i controlli corrispondenti. Un dato presente in due viste richiede una sola decisione. Come l’albero, l’elenco segue la configurazione del progetto: ogni livello porta il nome configurato e compaiono solo le tabelle e le viste attive a quel livello. Se la validazione è ancora attiva per una tabella che nel frattempo è stata disattivata, resta visibile con una nota, così puoi disattivarla. **Valida le osservazioni di questo progetto** è un’impostazione separata per tutto il progetto.

L’attivazione non contrassegna i dati esistenti. I nuovi dati pertinenti iniziano come **Da validare**; anche una modifica che fa entrare un dato in una vista scelta può contrassegnarlo. La disattivazione nasconde il contrassegno e il filtro senza cancellare le decisioni.

### Obiettivi e rapporti di sottoprogetto

**Obiettivi**, **Rapporti degli obiettivi** e **Rapporti di sottoprogetto** hanno impostazioni separate per tutto il progetto, inizialmente disattivate, con le stesse opzioni per includere i record esistenti. I normali diritti del sottoprogetto determinano chi può verificarli. Un obiettivo e ciascuno dei suoi rapporti sono validati separatamente: modificare un rapporto non riapre l’obiettivo. La validazione riguarda il record salvato, non una copia congelata di un rapporto generato o dei suoi dati di origine.

Moduli, icone e **Valida tutti i dati mostrati** funzionano come per controlli e misure. Se i rapporti sono mostrati nel modulo del sottoprogetto o dell’obiettivo, apri **Rapporti da validare** (nel sottoprogetto) o **Rapporti di obiettivi da validare** (nell’obiettivo) subito sotto la sezione dei rapporti. Se invece i rapporti sono nell’albero di navigazione, la lista di validazione li segue nell’albero. Queste liste includono i record restituiti, seguono l’ordine della lista di origine e offrono la navigazione avanti/indietro. Le tre tabelle compaiono anche nella **Lista di validazione** del sottoprogetto.

### Includere i dati esistenti

In **Configura la validazione**, ogni tabella/livello attivo e l’impostazione delle osservazioni indicano quanti record esistenti non hanno ancora uno stato di validazione e puoi validare. Scegli **Invia per la validazione** per esaminarli in seguito, oppure **Segna come validati** se ti fidi dei dati esistenti. Conferma il numero e l’ambito prima di qualsiasi modifica. Sono inclusi solo i record corrispondenti già presenti su questo dispositivo, una sola volta anche se più viste si sovrappongono. I record già da validare, validati o restituiti restano invariati.

Ogni record modificato crea una voce nella cronologia. Funziona anche offline: decisioni e diritti vengono verificati nuovamente durante la sincronizzazione. Se un record ha ricevuto uno stato nel frattempo, anche per una tua decisione su un altro dispositivo, questo non viene sostituito. L’app ripristina lo stato del server e ti avvisa. Anche un diritto revocato o un ambito disattivato può impedire la sincronizzazione.

## Verificare un dato

Finché un dato è da verificare, la sezione **Validazione** in cima al modulo ne mostra lo stato attuale. Dopo la validazione trovi il segno di spunta verde e la dicitura **Validato** sotto i campi del modulo, prima dei sottomoduli. Seleziona il titolo per leggere la discussione o rivedere la decisione.

Apri il dato. Una persona incaricata o che ha il ruolo di designer o proprietario per quel dato può:

- contrassegnarlo come **Validato**;
- **restituirlo** con un commento che spiega cosa modificare.

La decisione indica chi l’ha presa e quando. Una correzione di chi può scrivere ma non validare riporta un dato validato o restituito a **Da validare**. Quantità, taxa e file allegati fanno parte del dato principale, come le quantità di un rapporto di controllo o di misura.

Se qualcun altro ha modificato il dato – o le sue quantità, taxa o file – dopo che l’hai visto, il server non accetta la tua decisione. Succede soprattutto offline. L’app mostra di nuovo lo stato del server e ti chiede di verificare il dato ancora una volta. Anche la decisione di un’altra persona che valida, presa nel frattempo, conta come modifica.

### Rispondi e invia di nuovo

La **Discussione sulla validazione** conserva i commenti di restituzione e le risposte, con autori e date. Chi ha il diritto di scrittura e i validatori possono **Rispondere** senza cambiare lo stato. I normali lettori possono leggere la discussione, ma non rispondere.

Su un dato restituito, scrivi la tua spiegazione e scegli **Rispondi e invia di nuovo** per chiedere una nuova verifica senza modificare il contenuto. Il server salva la risposta e passa il dato a **Da validare** insieme, oppure non fa nessuna delle due cose. Per esempio: «Il conteggio include le plantule; la foto lo conferma.»

Le risposte offline mostrano **In attesa di sincronizzazione** e restano dopo il ricaricamento. Lo stato cambia solo dopo l’accettazione del server. Se nel frattempo il dato, la decisione o la discussione è cambiato, l’app conserva la risposta non inviata con una spiegazione: leggi la versione attuale, poi modifica e invia di nuovo la risposta. Una nuova risposta invalida anche una precedente decisione di validazione offline.

I messaggi inviati non possono essere modificati o eliminati. Restano dopo la validazione e seguono i diritti di lettura del dato; eliminando il dato si elimina la discussione. I commenti esistenti vengono conservati, anche quelli della cronologia disponibile.

## Trovare i dati da validare

L’albero di navigazione e le liste indicano con delle icone ciò che è ancora aperto:

- **Orologio grigio:** da validare
- **Freccia arancione all’indietro:** restituito

Su un sottoprogetto, un luogo e una cartella di controlli, misure, rapporti o viste di tabella, un numero accanto all’icona conta i dati che contiene. Passa con il mouse su un’icona per vederne il testo. La navigazione non segnala i dati validati; nel modulo, lo stato **Validato** ha un **segno di spunta verde**.

Filtra per **Da validare**, **Validato** o **Restituito**. Nelle liste dei controlli, delle misure e dei rapporti, **Valida tutti i dati mostrati** indica il numero prima della conferma; i dati esclusi dal filtro non cambiano.

### Una vista di ciò che resta da validare

Nell’albero di navigazione ogni lista con la validazione attivata è seguita dal suo nodo di validazione, anche per i luoghi e le singole viste: per esempio **Popolazioni da validare**, **Controlli da validare** o **Rilievi da validare**. Lo stesso nome configurato appare nel percorso di navigazione e nel titolo della lista. La lista comprende i dati **Da validare** e **Restituiti**, con i loro commenti. Le liste dei luoghi appaiono sotto il sottoprogetto o il luogo padre, quelle dei controlli, delle misure e dei rapporti sotto il loro luogo. Non occorrono un interruttore separato o una copia della vista. Le modifiche al nome o al filtro si applicano anche qui; disattivando l’ambito scompare il suo nodo. **Valida tutti i dati mostrati** e la navigazione avanti/indietro restano in questo ambito.

Nel modulo di una vista di tabella, i controlli e le misure si possono anche filtrare per **Stato di validazione**. Una vista del genere non viene proposta come ambito di validazione: un nuovo dato non ha ancora uno stato quando si decide il suo ambito.

### Verificare più luoghi

Apri la **Lista di validazione** nell’intestazione del sottoprogetto o nel suo albero di navigazione quando ci sono validazioni in sospeso. Riunisce luoghi, controlli, misure, i loro rapporti e osservazioni dei diversi livelli di luogo del sottoprogetto. Compaiono solo i dati negli ambiti di validazione attivati; le viste sovrapposte non creano duplicati.

Filtra per **Da validare**, **Restituito** o entrambi, scegli una tabella e cerca un’etichetta o un luogo. Ogni voce mostra il percorso del luogo e l’eventuale commento di restituzione. **Valida tutti i dati mostrati** considera solo i dati filtrati che puoi validare; la conferma ne indica il numero. Funziona anche offline; il server verifica i diritti durante la sincronizzazione.

Apri un dato nel suo modulo abituale. **Dato successivo da validare** segue la stessa lista filtrata, anche dopo la validazione del dato attuale. Il pulsante non valida nulla e il passaggio al dato successivo non è automatico. **Torna alla lista di validazione** conserva i filtri. Se non rimangono altri dati corrispondenti, il pulsante successivo è disattivato. Chi ha il diritto di scrittura può usare **Restituito** per trovare le correzioni da apportare nei diversi luoghi.

**Osservazioni:** quando la loro validazione è attivata, il sottoprogetto dell’importazione riceve un nodo **Osservazioni da validare**. Chi vi ha il diritto di scrittura può validarne le osservazioni anche prima che siano assegnate a un luogo. La decisione non cambia l’assegnazione. Per lavorare solo con osservazioni ritenute attendibili, scegli **Validato** nella lista. Gli altri stati non sono esclusi automaticamente da mappe, esportazioni o rapporti.

## Usare solo i dati validati

Esportazioni, grafici, rapporti e pubblicazioni GIS mostrano di regola tutti i dati, qualunque sia il loro stato. In un progetto che valida qualcosa, ognuno di essi può tralasciare i dati ancora **Da validare** o **Restituito**. I dati al di fuori della validazione contano come validati.

- **Esportazioni:** seleziona **Solo dati validati** prima di eseguire un'esportazione. Vale solo per quell'esecuzione.
- **Grafici:** attiva **Solo dati validati?** nel modulo del grafico. Il grafico mantiene l'impostazione.
- **Rapporti:** nel design di un rapporto, quando nessun blocco è selezionato, il pannello delle proprietà mostra **Impostazioni del design**. Attiva lì **Solo dati validati**. Vale per le tabelle, gli elenchi e i grafici del rapporto. Un rapporto di progetto lo applica anche ai rapporti di sottoprogetto che contiene. Un grafico o un design di rapporto di sottoprogetto con l'impostazione attivata continua ad applicarla.
- **Pubblicazioni GIS:** in una pubblicazione di luoghi, controlli o misure, attiva **Solo dati validati** sotto **Righe**.

Ogni dato conta secondo il proprio stato: un controllo validato di un luogo ancora da validare conta. Un luogo che decide solo quali altri dati includere continua a farlo, per esempio una popolazione di cui sono elencate le misure. Viene tralasciato solo dove si contano i luoghi stessi. Quantità, taxa e file seguono il loro controllo o la loro misura.

Le esportazioni funzionano diversamente: un'esportazione legge ogni tabella già filtrata. Se il suo SQL collega i controlli al loro luogo, un luogo ancora da validare tralascia anche i suoi controlli.

Le opzioni compaiono solo nei progetti che validano qualcosa. Un'opzione già attivata resta visibile.

## Controlli di qualità e validazione

I controlli di qualità sono query progettate per trovare incoerenze nei dati. La validazione è una fase manuale del controllo di qualità dei dati appena inseriti o modificati. Nessuno dei due blocca l’inserimento dei dati.
