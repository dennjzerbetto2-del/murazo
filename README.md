# Murazo

Murazo è una whiteboard collaborativa ispirata a Miro, costruita con Next.js, React, Konva e Zustand. Permette di creare board illimitate, disegnare forme, scrivere testo formattato, incollare immagini e organizzare il tutto in frame, con salvataggio automatico su un database SQLite locale e sincronizzazione in tempo reale tra utenti.

## Funzionalità

- **Board illimitate** con titolo modificabile, elenco delle board e salvataggio automatico incrementale.
- **Sincronizzazione in tempo reale** tra utenti sulla stessa board tramite op log e streaming SSE, con ripresa automatica dopo una disconnessione.
- **Pan e zoom** della tela con rotella del mouse, indipendenti per ogni utente.
- **Post-it** colorati con testo modificabile.
- **Forme**: rettangoli, ellissi e cerchi, con colore di riempimento/bordo, emoticon centrale e testo a lato.
- **Testo formattato**: dimensione, grassetto, corsivo, sottolineato, colore e allineamento.
- **Linee e connettori** con stile pieno/tratteggiato/punteggiato, frecce e aggancio alle forme.
- **Frame** per raggruppare visivamente aree della board.
- **Immagini**: upload, incolla dagli appunti (`Ctrl/Cmd + V`), copia negli appunti (`Ctrl/Cmd + C`), ridimensionamento e spostamento.
- **Presenza**: elenco delle sessioni attive sulla board con avatar e heartbeat.
- **Permessi**: l'amministratore crea le board e può modificare qualsiasi elemento; gli ospiti entrano dal link senza autenticazione e possono creare, modificare ed eliminare solo i propri elementi.
- **Copia e incolla di elementi**: chiunque può copiare un elemento presente sulla board (anche di un altro ospite) e incollarlo come nuova copia di cui diventa proprietario.
- **Selezione multipla** con trasformazione, riordino dei livelli, eliminazione con `Delete`/`Backspace`.
- **Esportazione** della board in SVG (vettoriale) e PDF (una pagina, con immagini incluse) dal menu in alto.

> Nota: gli elementi, l'ordine e il titolo sono sincronizzati in tempo reale; le modifiche concorrenti sullo stesso elemento sono risolte con last-write-wins. La viewport (pan/zoom) resta locale a ogni utente. La presenza è indicata tramite sessioni con heartbeat; i cursori live non sono ancora implementati.

## Stack tecnico

| Area | Tecnologia |
| --- | --- |
| Framework | Next.js 16.5 (App Router, Turbopack) |
| UI | React 19, Tailwind CSS 4 |
| Canvas | Konva 10 + react-konva 19 |
| Stato | Zustand 5 |
| Persistenza | SQLite tramite `node:sqlite` (`DatabaseSync`) |
| Sincronizzazione | Op log incrementale + SSE (`EventSource`) |
| Icone | lucide-react |
| ID | nanoid |

## Requisiti

- **Node.js 24+** (consigliato). Il minimo è Node.js 22.5, necessario per `node:sqlite`.
- **Yarn 1.22** tramite Corepack (`packageManager` è dichiarato in `package.json`).

## Avvio in locale

```bash
corepack enable
corepack yarn install
corepack yarn dev
```

Apri [http://localhost:3000](http://localhost:3000) e accedi con la password amministratore (default `admin`, configurabile con `MURAZO_ADMIN_PASSWORD`). Gli ospiti ricevono il link di una board e non devono accedere.

## Script

| Comando | Descrizione |
| --- | --- |
| `corepack yarn dev` | Avvia il server di sviluppo |
| `corepack yarn build` | Build di produzione |
| `corepack yarn start` | Avvia la build di produzione |
| `corepack yarn lint` | Esegue ESLint |
| `npx tsc --noEmit` | Controllo dei tipi TypeScript |

## Configurazione

Variabili d'ambiente opzionali:

| Variabile | Default | Descrizione |
| --- | --- | --- |
| `MURAZO_DB` | `data/murazo.db` | Percorso del database SQLite |
| `MURAZO_UPLOADS_DIR` | `data/uploads` | Cartella in cui vengono salvate le immagini caricate |
| `MURAZO_ADMIN_PASSWORD` | `admin` | Password dell'amministratore (cambiala in produzione) |

I file `.env*` sono ignorati da Git.

## Utenti e permessi

- **Amministratore**: accede da `/` con `MURAZO_ADMIN_PASSWORD`; può creare, rinominare ed eliminare board e modificare qualunque elemento. Il token admin è conservato in `localStorage`.
- **Ospite**: non deve autenticarsi. Alla prima apertura di una board il browser riceve dal server un'identità anonima (`guests`) e la conserva in `localStorage`; da quel momento può aggiungere, modificare ed eliminare solo gli elementi che ha creato.
- **Copia e incolla**: `Ctrl/Cmd + C` copia gli elementi selezionati (anche di altri ospiti) e `Ctrl/Cmd + V` ne crea una copia nella board; la copia appartiene a chi la incolla. Le immagini selezionate vengono copiate anche negli appunti di sistema come PNG.
- **Template**: chiunque può inserire un template nella board; salvataggio, rinomina ed eliminazione dei template sono riservati all'amministratore.
- Gli elementi creati prima dell'introduzione dei proprietari, o privi di `ownerId`, sono considerati dell'amministratore.
- Il controllo è applicato sia lato client (niente trascinamento, modifica o eliminazione degli elementi altrui) sia lato server sull'endpoint delle operazioni.

## Persistenza

- Il database SQLite usa la modalità WAL e contiene le tabelle `boards`, `elements`, `sessions`, `guests`, `board_ops` e `element_tombstones`.
- Gli elementi della board vengono salvati come JSON con un indice di profondità (`z`).
- Le modifiche passano da un op log incrementale (`board_ops`): ogni operazione riceve un `seq` monotono, viene applicata a `elements` in transazione e diffusa agli altri client via SSE.
- Le cancellazioni vengono registrate in `element_tombstones`, così un upsert arrivato in ritardo non può far ricomparire un elemento eliminato.
- Le immagini vengono salvate su disco (max 20 MB) e servite da `/api/uploads/[id]`; nella board viene memorizzato solo l'URL.
- La cartella `data/` (database e upload) è esclusa dal repository.

## Sincronizzazione

- Il client confronta lo stato Zustand prima/dopo ogni modifica e invia solo le operazioni necessarie (upsert, delete, ordine, titolo), con batching ogni ~80 ms.
- Il server assegna un `seq` a ogni operazione e la trasmette agli altri client tramite `GET /api/boards/[id]/events` (SSE).
- In caso di riconnessione il client riprende dall'ultimo evento ricevuto (`Last-Event-ID`); il server replica le operazioni perse leggendole da `board_ops`.
- In caso di errore di rete le operazioni restano in coda e vengono ritentate; alla chiusura della pagina viene tentato un invio `keepalive`.
- I conflitti sono risolti per elemento con last-write-wins; l'eliminazione di una forma scollega le linee collegate anche lato server.
- Il fan-out SSE è in memoria: l'architettura presuppone una singola istanza Node. L'op log non viene ancora compattato.

## API

| Metodo | Endpoint | Descrizione |
| --- | --- | --- |
| `POST` | `/api/admin/login` | Login amministratore, restituisce il token |
| `GET` | `/api/admin/session` | Verifica il token amministratore |
| `POST` | `/api/guests` | Crea o riconferma l'identità anonima di un ospite |
| `GET` | `/api/boards` | Elenco delle board (solo admin) |
| `POST` | `/api/boards` | Crea una board (solo admin) |
| `GET` | `/api/boards/[id]` | Dettaglio board con elementi, viewport e `rev` |
| `PUT` | `/api/boards/[id]` | Salvataggio legacy dell'intera board (solo admin) |
| `DELETE` | `/api/boards/[id]` | Elimina una board (solo admin) |
| `POST` | `/api/boards/[id]/ops` | Invia un batch di operazioni incrementali (richiede token admin o ospite) |
| `GET` | `/api/boards/[id]/events` | Stream SSE delle operazioni (`?since=` o `Last-Event-ID`) |
| `GET` | `/api/boards/[id]/sessions` | Sessioni attive sulla board |
| `POST` | `/api/boards/[id]/sessions` | Crea una sessione |
| `PATCH` | `/api/sessions/[id]` | Heartbeat della sessione |
| `DELETE` | `/api/sessions/[id]` | Chiude la sessione |
| `POST` | `/api/uploads` | Carica un'immagine |
| `GET` | `/api/uploads/[id]` | Serve un'immagine caricata |

## Struttura del progetto

```text
src/
  app/
    page.tsx                 # Home con elenco e creazione board
    board/[id]/              # Vista board, sincronizzazione e presence
    api/                     # Route handler delle API
    layout.tsx
    globals.css
  components/
    canvas/CanvasBoard.tsx   # Stage Konva, strumenti, rendering elementi
    ui/Toolbar.tsx           # Selezione strumenti
    ui/PropertiesPanel.tsx   # Proprietà dell'elemento selezionato
    ui/BoardHeader.tsx       # Titolo, stato salvataggio, sessioni
  lib/
    db.ts                    # SQLite, board, elementi, sessioni, ospiti e op log
    board-sync.ts            # Diff dello store, coda op, SSE client
    board-events.ts          # Fan-out SSE in memoria
    board-auth.ts            # Risoluzione del principal admin/ospite
    admin-auth.ts            # Password e token dell'amministratore
    guest-identity.ts        # Identità anonima persistente dell'ospite
    ownership.ts             # Proprietà degli elementi e permessi
    element-clipboard.ts     # Appunti interni per copiare/incollare elementi
    line-geometry.ts         # Geometria condivisa di forme e linee
    uploads.ts               # Storage delle immagini
    boards-client.ts         # Client API delle board
    images-client.ts         # Appunti e upload immagini
  store/useBoardStore.ts     # Stato Zustand della board
  types/                     # Tipi degli elementi, delle API e della sync
data/                        # SQLite e upload (ignorata da Git)
logo/logo.jpg                # Logo sorgente
public/logo.png              # Logo usato dall'app
```

## Aggiungere un nuovo tipo di elemento

1. Aggiungi il tipo in `src/types/index.ts` e includilo nell'unione `CanvasElement`.
2. Aggiungi lo stato e le azioni necessarie in `src/store/useBoardStore.ts`.
3. Aggiungi il rendering in `src/components/canvas/CanvasBoard.tsx`.
4. Aggiungi lo strumento in `src/components/ui/Toolbar.tsx`.
5. Aggiungi i controlli in `src/components/ui/PropertiesPanel.tsx`.

## Licenza

[MIT](./LICENSE)
