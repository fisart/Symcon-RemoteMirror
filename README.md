# RemoteSync 1.25.1

RemoteSync mirrors IP-Symcon variables between installations. The same library contains the existing sender and the new RemoteSync Receiver companion. Upgrade the existing library on each participating installation. RemoteSync then creates and configures its receiver from the saved target, root and Secrets references.

For a GitHub-based upgrade, select `main` for the existing RemoteSync library in Symcon Module Control. Keep the existing sender instance and its saved configuration. Apply the same library version to destinations during the same maintenance window.

Use the [current administration and verification guide](docs/administration-1.24.0.md) for passkey access, route setup, variable options, receiver health and one-apply verification.

Version 1.25.1 shows **Receiver reachable · No variables selected** on the route card when a receiver answers and the target has no active selections. The selected route explains receiver and delivery failures and shows what to check next.

Version 1.25.0 uses delivery acknowledgements and receiver probes as separate evidence. Connections shows when the last batch was acknowledged, which source variables it carried, and whether delivery is retrying or had unacknowledged items. The sender also checks verified receivers with no delivery lane.

Version 1.24.0 starts initial synchronization after **Apply route** when the sender is already enabled. A sender that was paused stays paused. **Connections** refreshes recorded health while open and shows **Waiting for first receiver check** until the first result. Saved-route folder pairs use the same explorer controls as the Add route wizard.

Version 1.23.1 clears the remote destination when the server changes, preserves local selections, and shows save blockers in a **Problem / What to do** table. The Variables step can show or hide object IDs while still allowing ID search.

Version 1.23.0 adds **New folder** to both folder pickers in the Folder pair step. The wizard selects the newly created category.

Version 1.18.0 puts target setup under Connections with separate Status, Folder pairs and Variables views. Add target and Edit target use a wizard that lists Password Manager key names, verifies the selected Symcon server over HTTPS, and suggests receiver and Secrets IDs only where it can verify them. Target edits are staged for review. Applying a draft still requires paused capture and drained delivery. Verify saved companion remains a separate action after applying a target.

Version 1.18.1 lists keys whose HTTPS endpoint matches an active Password Manager mesh route under Symcon servers, including instances that have no saved RemoteSync target. Key names are usable while matching runs. Matching reads the directory and saved key records locally. Continuing in the wizard verifies the selected server.

Version 1.18.2 labels both `*.ipmagic.de` and `*.symcon.link` as IPMagic in the target wizard. Mesh matching still uses the full hostname and port.

Version 1.19.0 adds the connections from the shared Password Manager record `Symcon Systems Access Data` to the target wizard and the console's remote target list. A new target can refer to a system ID and its IPMagic or own-domain API endpoint. Existing targets retain their exact Password Manager key names, as does the local return key for reverse actions. The sender resolves the connection from Password Manager when it is used, so rotating the source password does not require resaving the RemoteSync target.

Version 1.19.1 limits Add target to Symcon server connections. Edit target still offers saved Password Manager keys for existing configurations. After verifying a server, browse the remote object tree or look up a folder ID to select the receiver folder before a companion exists. The picker loads only the branch or ID requested.

Version 1.20.0 opens branches inline in the receiver-folder explorer and retains loaded pages for the open picker. It prefetches one next page per visible expanded branch and reveals an object ID through its ancestor path. Only categories and instances can be selected as receiver folders.

Version 1.20.1 shows only categories and instances in the receiver tree. Click the folder or instance name to select it. Show object IDs displays the optional ID column.

Version 1.21.0 shows more folders in open branches and adds New folder to the receiver picker. Create a category at the top level or inside the selected folder. Creation writes the category to the verified destination immediately and selects it in the wizard. Saving the target remains a separate step.

Version 1.22.0 introduced Add route, which saves the server, receiver, folder pair and variable selections together. That release left capture paused after apply. Version 1.24.0 preserves the sender’s capture state.

Version 1.16.1 restores the existing receiver RPC signature for tree browsing and idle checks. Name search uses a separate receiver operation.

Version 1.16.0 brings the console’s target setup, root assignment and variable controls to **Connections → Manage targets, folders and selections**. The source and destination pickers can locate existing folders before they are mapped. See [setup and verification](docs/connection-controls-1.16.0.md).

Version 1.15.1 forwards the protected page request context to the native Secrets backend during session validation. This prevents repeated passkey prompts when Symcon does not pass HTTP globals across instances. Native Portal sign-in requires a Secrets backend with the context-aware session API.

Version 1.15.0 adds the five-tab Portal administration page, on-demand object trees, and sender-scheduled idle receiver checks. Opening the page reads local status and does not trigger a receiver request. See [setup, verification and recovery](docs/administration-1.15.0.md).

Version 1.14.9 lets web administration recognize the native portal session cookie after passkey sign-in. Missing or ambiguous sessions still fail authentication.

Version 1.14.8 restores [configuration backup validation](docs/backup-validation-1.14.8.md) without changing the export format.

Version 1.14.1 adds receiver setup diagnostics. Compare the sender's **Debug log** with the **Debug log** under the destination's **RemoteSync Receiver** instance. The sender records the protocol reply type, and the receiver records its setup stage and result.

Version 1.14.2 fixes receiver setup when Symcon returns protocol 2 as the JSON-RPC string `"2"`. Update the sender to 1.14.2. Its existing 1.14.1 destination receivers can continue serving it.

Version 1.14.7 follows source renames and moves on the next delivered update when a unique mirror is still in its last recorded matching layout. The receiver updates the mirror in place and keeps its object ID and link targets.

Version 1.14.6 resolves duplicate mirror references when exactly one existing mirror matches the full relative source path. It updates that mirror in place and preserves existing object IDs and link targets. An unresolved match pauses that variable while the remaining variables continue to sync.

Version 1.14.5 pauses delivery for a missing source object or destination root and logs its object ID. Healthy mappings continue to sync. Pending **Full History** stays queued for the original mapping.

Version 1.14.4 handles incomplete Let's Encrypt YE2 chains on sender HTTPS connections. It uses bundled public issuers that validate against the installation's CA file and keeps certificate and hostname verification enabled. Existing targets and Secrets entries carry forward.

Version 1.14.3 adds delivery diagnostics to the receiver's **Debug log** variable and the Symcon system log. Setup, the first batch after reload, and delivery errors appear automatically. Enable **Trace every received batch** on the receiver to see every batch.

**Immediate** removes the batching delay. **Full History** retains every accepted update, including repeated equal values, until the receiver acknowledges it. Select both for urgent signals whose history matters. Ordinary updates keep the latest pending value and may be dropped after a failed send.

[1.14.0 installation, migration, operation and rollback](docs/upgrade-1.14.0.md)

**Deutsch.** Die vorhandene Bibliothek auf jedem beteiligten System aktualisieren. RemoteSync richtet die Empfängerinstanzen anhand der bestehenden Konfiguration ein. **Immediate** sendet ohne Sammelwartezeit. **Full History** speichert jeden angenommenen Wert bis zur Bestätigung. Für dringende Signale mit vollständigem Verlauf beide Optionen wählen. Normale Meldungen können zusammengefasst werden oder bei einem Sendefehler entfallen.

Seit 1.14.9 erkennt die Webverwaltung nach der Passkey-Anmeldung auch das Sitzungscookie des Portals. Version 1.14.8 korrigiert die Prüfung von Konfigurationssicherungen.

Die [deutschen Ablaufdiagramme und Parametertabellen für 1.9.8](https://github.com/fisart/Symcon-RemoteMirror/blob/10396b1f14c2605dff9752f1a2a01d8f9cb71d25/README.md) dokumentieren den früheren Stand. Für die aktuelle Installation gilt die [Upgrade-Anleitung](docs/upgrade-1.14.0.md).

<details><summary>Historical documentation through 1.13.0 / Frühere Dokumentation bis 1.13.0</summary>

# Hochperformante, bidirektionale Synchronisierung von Variablen-Strukturen zwischen entfernten IP-Symcon Systemen

## 1. Einführung & Problemstellung

In komplexen IP-Symcon-Umgebungen mit mehreren Standorten (z. B. Haupthaus, Gartenhaus, Büro) stellt die Synchronisation von Daten eine Herausforderung dar. Klassische Lösungen leiden oft unter:

- **Hoher Netzwerklast:** Viele Einzel-RPC-Aufrufe verzögern das System.
- **Wartungsaufwand:** Manuelles Anlegen von Variablen und Profilen auf Zielsystemen ist fehleranfällig.
- **Fehlende Interaktion:** Reine Visualisierung von Werten reicht meist nicht aus; eine Steuerung zurück zum Quellsystem ist oft komplex zu realisieren.

## 2. Die Lösung: Das RemoteSync-Prinzip (v1.12.0)

RemoteSync fungiert als intelligente Brücke, die nicht nur Daten überträgt, sondern die Logik zur Steuerung direkt mitliefert ("Injected Gateway"). **Version 1.12.0** führt das hocheffiziente **Multi-Lane-Modell** sowie Mechanismen zur absoluten Datensicherheit bei Leitungsausfällen ein.

- **Autonomes Worker-Modell:** Das Modul nutzt ein event-getriebenes System mit Semaphoren auf Server-Ebene. Seit v1.6.1 arbeitet das Modul vollständig asynchron und timer-frei.
- **Multi-Lane-Parallelismus (v1.9.0):** Daten werden auf mehrere parallele Übertragungswege (Lanes) verteilt. Dies verhindert, dass eine einzelne hochfrequente Variable den gesamten Sync-Prozess blockiert.
- **Aggregiertes Metriken-Modell (v1.10.0):** Performance-Daten werden über ein einstellbares Intervall gesammelt und als Durchschnittswerte veröffentlicht, um die Systemlast zu minimieren.
- **Safety Circuit Breaker (v1.12.0):** Ein einstellbares Puffer-Limit (`MaxBufferSize`) schützt den Arbeitsspeicher vor Überlastung bei langandauernden Leitungsausfällen.
- **Chronologische Recovery (v1.12.0):** Gescheiterte Übertragungen werden automatisch an den Anfang der Lane zurückgeschrieben, ohne neuere Werte zu überschreiben.
- **Atomares State-Locking (v1.6.4):** Zur Vermeidung von Race Conditions nutzt das Modul einen internen State-Lock (`RS_StateLock`), der den Zugriff auf den Puffer threadsicher regelt.
- **Echtzeit-Event-Erfassung (v1.6.3):** Werte werden im Moment des Events direkt eingefroren ("Captured").
- **Full-History / Anti-Conflation (v1.6.2):** Optional lückenlose Historie aller Änderungen. Seit v1.11.6 durch eindeutige History-Keys im Puffer geschützt.
- **cURL-Transport-Layer (v1.9.9):** Hochstabiler Versand mit präzisen Timeouts via cURL.
- **Profil-Replikation:** Lokale Variablenprofile werden automatisch auf dem Zielsystem erstellt.
- **Unified Dashboard:** Ermöglicht die Zusammenführung vieler Quell-Systeme in einer einzigen Benutzeroberfläche (Symcon UI / IPSView).

## 3. Datenfluss & Architektur

### A. Synchronisations-Ablauf (Logik v1.12.0)

```mermaid
sequenceDiagram
    participant V as Lokale Variable
    participant MOD as RemoteSync (Logic)
    participant ST as _SyncState (Attribute)
    participant FB as FlushBuffer (Lane-Worker)
    participant REM as Remote Server

    V->>MOD: Wertänderung (Event)
    MOD->>MOD: Wert sofort einfrieren (Capture)
    MOD->>MOD: Lane-Berechnung (ID % LaneCount)
    
    rect rgb(230, 240, 255)
        Note over MOD,ST: State-Lock (v1.6.4)
        MOD->>ST: In Lane-Segment schreiben (v1.12.0 Safety Check)
    end
    
    MOD->>MOD: Pre-Flight Check (Lane-Semaphore frei?)
    
    alt Lane-Semaphore frei
        MOD->>FB: Startet Worker für Lane X
    else Lane-Semaphore belegt
        MOD->>MOD: Thread beendet (Daten warten im Bucket)
    end

    loop Chunking-Zyklus (400 Items)
        FB->>FB: Einnimmt Lane-Semaphore (Lock)
        rect rgb(230, 240, 255)
            Note over FB,ST: State-Lock
            FB->>ST: Entnehme max. 400 Items
        end
        
        FB->>REM: RPC-Batch via cURL (60s Timeout)
        
        alt Erfolg
            FB-->>MOD: Metriken aggregieren (v1.10.0)
        else Fehler / Timeout
            Note over FB,ST: Chronologische Recovery (v1.12.0)
            FB->>ST: Items an den Anfang der Lane zurückschreiben
        end
        
        FB->>ST: Yield-Check (Lane leer?)
    end
```

### B. Worker-Modell & Parallelität

RemoteSync nutzt System-Semaphoren zur Steuerung der Parallelität auf Basis des **Ziel-Servers (Folder Name)** sowie der **Lane-ID** (v1.9.0). Dies garantiert, dass pro Lane immer genau eine Verbindung aktiv ist, was den Netzwerk-Overhead massiv reduziert, während verschiedene Lanes desselben Servers parallel arbeiten können.

### C. Das "Unified Dashboard" (N:1 Föderation)

```mermaid
graph RL
    subgraph "Zentrale (Master UI)"
        MainUI[Zentrale Visualisierung]
        Var1[Spiegel Haus A]
        Var2[Spiegel Haus B]
        MainUI --> Var1
        MainUI --> Var2
    end
    subgraph "Standort A"
        S1[Server A] -->|Sync| Var1
        Var1 -->|Action| S1
    end
    subgraph "Standort B"
        S2[Server B] -->|Sync| Var2
        Var2 -->|Action| S2
    end
```

## 4. Dateneffizienz & Gruppierungslogik

### A. Das "Last-Value-Wins" Prinzip

Um die Netzwerklast zu minimieren, bereinigt RemoteSync den Puffer pro Server automatisch. Befinden sich mehrere Aktualisierungen derselben Variable gleichzeitig im Bucket, wird im Standardmodus nur der **zuletzt erfasste Wert** übertragen. Seit **v1.6.2** kann über die Option **"Full History"** eine lückenlose Übertragung erzwungen werden, die seit **v1.11.6** durch persistente Keys auch bei Verbindungsabbrüchen geschützt ist.

### B. Gruppierung nach Servern & Lanes (v1.9.0)

Die Zusammenfassung erfolgt nach den definierten **Targets (Folder)** und wird innerhalb dieser auf die konfigurierten **Lanes** verteilt. Ein langsames Netzwerk zu _Server A_ beeinträchtigt niemals die Geschwindigkeit zu _Server B_.

### C. Garantierte Chronologie (v1.12.0)

Das System garantiert eine strikte Sequenzierung. Durch die **Prepend-Logik (v1.12.0)** werden gescheiterte Pakete bei der Recovery wieder an den Anfang des Puffers gestellt, sodass die zeitliche Abfolge auch nach einem Timeout erhalten bleibt.

## 5. Performance Monitoring (Aggregiert v1.10.0)

Über das `PerformanceInterval` werden die Sensoren aktualisiert:

- **RTT (ms):** Durchschnittliche Dauer der Netzwerk-Transaktion.
- **Batch Size (Items):** Summe der Änderungen im Intervall.
- **Payload Size (KB):** Summe der übertragenen Datenmenge.
- **Errors (Count):** Kumulativer Zähler für Fehlversuche.
- **Skipped (Count):** Durch "Last-Value-Wins" verworfene Werte.
- **Lag (s):** Durchschnittliche Verzögerung vom Event bis zum Versand.
- **Queue (Count):** Aktueller Füllstand aller Lanes zum Zeitpunkt der Veröffentlichung.

## 6. Parametrisierung

- **Schritt 1:** Remote-Ziele (Folder Name, SEC-Key, Script Root ID, LaneCount, PerformanceInterval, MaxBufferSize).
- **Schritt 2:** Zuordnung lokaler Quell-Objekte (Roots) zu den Foldern.
- **Schritt 3:** Auswahl der Variablen (Sync, Full History, R-Action, Remote Löschen).

## 7. Vergleich: RemoteSync (RS) vs. Natives Sync Remote

| Merkmal          | IP-Symcon "Sync Remote" (Nativ)                | RemoteSync (v1.12.0)                        |
| :--------------- | :--------------------------------------------- | :------------------------------------------ |
| **Philosophie**  | **Full-Inclusion:** Import des gesamten Baums. | **Selective-Push:** Export gewählter Daten. |
| **Richtung**     | Server zieht (Pull).                           | Quelle drückt (Push).                       |
| **Ressourcen**   | Hohe Last durch Voll-Synchronisation.          | Optimiert durch 400er Batches & Lanes.      |
| **Verbindungen** | Variabel                                       | **Strikt 1 pro Lane (Parallel möglich)**    |
| **Historie**     | Nur aktueller Zustand                          | **Wählbare Full-History (v1.11.6 safe)**    |

## 8. Sicherheit & Stabilität

- **SEC-Modul:** Keine Speicherung von Passwörtern im Modul.
- **Circuit Breaker (v1.12.0):** Schutz vor RAM-Überlastung durch `MaxBufferSize`.
- **Atomarität (v1.6.4):** Threadsicherheit durch `RS_StateLock`.
- **Verschlüsselung:** TLS-verschlüsseltes HTTPS via cURL.
- **Referenz-Schutz:** Identifikation via `ObjectInfo` (`RS_REF:Key:ID`).


# Dokumentation: Datenstruktur im Password Vault (Secrets Manager)

Damit das **RemoteSync-Modul** eine gesicherte Verbindung zu einem entfernten System aufbauen kann, müssen die Zugangsdaten im IP-Symcon Password Vault (SEC-Modul) in einem spezifischen Format hinterlegt werden.

## 1. Der Identifikator (Secret Key)
Der **Schlüssel** (Name), unter dem die Daten im Password Vault gespeichert werden, ist frei wählbar (z. B. `Haus_Garten` oder `Server_Zentrale`). 

Dieser Name muss exakt so in der Konfiguration des RemoteSync-Moduls unter **Step 1: "Remote Server Key"** eingetragen oder ausgewählt werden. Er dient als Verknüpfung zwischen dem Modul und dem Vault.

## 2. Der Inhalt (JSON-Array)
Als Wert für diesen Schlüssel muss ein **JSON-kodierter String** hinterlegt werden. RemoteSync erwartet ein assoziatives Array mit drei Kern-Informationen.

### A. Beispiel-Struktur (JSON)
```json
{
    "URL": "deine-subdomain.ip-symcon.de:3777",
    "User": "deine-email@beispiel.de",
    "PW": "dein-fernzugriffs-passwort"
}
```

### B. Feld-Definitionen & Fallbacks
Das Modul ist tolerant gegenüber der Groß-/Kleinschreibung. Es prüft die Felder in der folgenden Reihenfolge:

| Information | Primärer Key | Erlaubte Alternativ-Keys (Fallbacks) | Beschreibung |
| :--- | :--- | :--- | :--- |
| **Server-Adresse** | `URL` | `url`, `Url` | Adresse des Zielsystems inkl. Port (ohne `https://`). |
| **Benutzername** | `User` | `user`, `Username` | E-Mail des Symcon-Kontos für den Fernzugriff. |
| **Passwort** | `PW` | `pw`, `Password` | Das zugehörige Fernzugriffs-Passwort (API-Passwort). |

## 3. Technische Verarbeitung
Intern nutzt das Modul den Schlüssel, um die Daten sicher abzurufen und daraus die authentifizierte cURL-Verbindung aufzubauen:

1.  **Abruf:** `$json = SEC_GetSecret($secID, $remoteKey);`
2.  **Dekodierung:** `$data = json_decode($json, true);`
3.  **URL-Generierung:** 
    `https://[USER]:[PASSWORT]@[URL]/api/`

## 4. Einrichtungsschritte
1.  Öffne die Instanz des **Password Vault (SEC-Modul)** auf deinem lokalen System.
2.  Erstelle einen neuen Eintrag.
3.  **Name:** Gib einen eindeutigen Identifikator ein (z. B. `Remote_Server_A`).
4.  **Wert:** Kopiere das oben beschriebene JSON-Format hinein und passe deine Daten an.
5.  Wähle im **RemoteSync-Modul** unter Step 1 bei "Remote Server Key" genau diesen Namen (`Remote_Server_A`) aus.

---
---

# High-Performance, Bidirectional Synchronization of Variable Structures Between Remote IP-Symcon Systems

## 1. Introduction & Problem Statement

In complex IP-Symcon environments with multiple locations (e.g., main house, garden house, office), data synchronization is a challenge. Classic solutions often suffer from:

- **High Network Load:** Numerous individual RPC calls slow down the system.
- **Maintenance Effort:** Manually creating variables and profiles on target systems is error-prone.
- **Lack of Interaction:** Pure visualization is often insufficient; controlling the source system from the remote site is complex to implement.

## 2. The Solution: The RemoteSync Principle (v1.12.0)

RemoteSync acts as an intelligent bridge that not only transfers data but also injects the control logic directly ("Injected Gateway"). **Version 1.12.0** introduces the high-efficiency **Multi-Lane Model** and mechanisms for absolute data safety during outages.

- **Autonomous Worker Model:** The module uses an event-driven system with semaphores at the server level. Since v1.6.1, the module is completely asynchronous and timer-free.
- **Multi-Lane Parallelism (v1.9.0):** Data is distributed across multiple parallel paths (Lanes). This prevents a single high-frequency variable from blocking the entire sync process.
- **Aggregated Metrics Model (v1.10.0):** Performance data is collected over a configurable interval and published as averages to minimize system load.
- **Safety Circuit Breaker (v1.12.0):** A configurable buffer limit (`MaxBufferSize`) protects memory from exhaustion during long-term outages.
- **Chronological Recovery (v1.12.0):** Failed transmissions are automatically prepended to the lane buffer without overwriting newer values.
- **Atomic State-Locking (v1.6.4):** To prevent race conditions, the module uses an internal state lock (`RS_StateLock`) to regulate buffer access in a thread-safe manner.
- **Real-Time Event Capture (v1.6.3):** Values are captured at the exact moment of the event.
- **Full-History / Anti-Conflation (v1.6.2):** Optional gapless history of all changes. Since v1.11.6, protected by unique history keys in the buffer.
- **cURL Transport Layer (v1.9.9):** Highly stable transmission with precise timeouts via cURL.
- **Profile Replication:** Local variable profiles are automatically created on the target system.
- **Unified Dashboard:** Enables the merging of many source systems into a single user interface (Symcon UI / IPSView).

## 3. Data Flow & Architecture

### A. Synchronization Flow (Logic v1.12.0)

(See Sequence Diagram in German Section 3.A)

### B. Worker Model & Parallelism

RemoteSync uses system semaphores to control concurrency based on the **Target Server (Folder Name)** and the **Lane-ID** (v1.9.0). This guarantees that exactly one connection is active per lane, massively reducing network overhead, while different lanes of the same server can operate in parallel.

### C. Unified Dashboard (N:1 Federation)

```mermaid
graph RL
    subgraph "Central (Master UI)"
        MainUI[Central Visualization]
        Var1[Mirror House A]
        Var2[Mirror House B]
        MainUI --> Var1
        MainUI --> Var2
    end
    subgraph "Location A"
        S1[Server A] -->|Sync| Var1
        Var1 -->|Action| S1
    end
    subgraph "Location B"
        S2[Server B] -->|Sync| Var2
        Var2 -->|Action| S2
    end
```

## 4. Data Efficiency & Grouping Logic

### A. The "Last-Value-Wins" Principle

To minimize network load, RemoteSync automatically cleans the buffer per server. In standard mode, if multiple updates for the same variable are in the bucket simultaneously, only the **most recent value** is transmitted. Since **v1.6.2**, the **"Full History"** option can be used to force a gapless transmission, protected by persistent keys since **v1.11.6** even during disconnects.

### B. Grouping by Servers & Lanes (v1.9.0)

Data bundling is Separation by the defined **Targets (Folders)** and distributed to the configured **Lanes**. A slow network to _Server A_ will never affect the synchronization speed to _Server B_.

### C. Guaranteed Chronology (v1.12.0)

The system guarantees strict sequencing. Through **Prepend Logic (v1.12.0)**, failed packages are placed back at the beginning of the buffer during recovery, ensuring chronological order even after a timeout.

## 5. Performance Monitoring (Aggregated v1.10.0)

Sensors are updated based on the `PerformanceInterval`:

- **RTT (ms):** Average duration of the network transaction.
- **Batch Size (Items):** Total number of changes in the interval.
- **Payload Size (KB):** Total data volume transferred.
- **Errors (Count):** Cumulative counter for failed attempts.
- **Skipped (Count):** Values discarded by "Last-Value-Wins".
- **Lag (s):** Average delay from event to transmission.
- **Queue (Count):** Current level of all lanes at the time of publication.

## 6. Parameterization

- **Step 1:** Define remote targets (Folder Name, SEC-Key, Script Root ID, LaneCount, PerformanceInterval, MaxBufferSize).
- **Step 2:** Map local source objects (Roots) to folders.
- **Step 3:** Individual selection (Sync, Full History, R-Action, Remote Delete).

## 7. Comparison: RemoteSync (RS) vs. Native Sync Remote

| Feature         | IP-Symcon "Sync Remote" (Native)               | RemoteSync (v1.12.0)                         |
| :-------------- | :--------------------------------------------- | :------------------------------------------- |
| **Philosophy**  | **Full-Inclusion:** Import of the entire tree. | **Selective-Push:** Export of selected data. |
| **Direction**   | Server pulls.                                  | Source pushes.                               |
| **Resources**   | High load due to full sync.                    | Optimized via 400-item Batches & Lanes.      |
| **Connections** | Variable                                       | **Strictly 1 per Lane (Parallel possible)**  |
| **History**     | Current state only                             | **Selectable Full-History (v1.11.6 safe)**   |

## 8. Security & Stability

- **SEC Module:** No passwords stored within the module.
- **Circuit Breaker (v1.12.0):** Protection against memory exhaustion via `MaxBufferSize`.
- **Atomicity (v1.6.4):** Thread-safety through `RS_StateLock`.
- **Encryption:** TLS-encrypted HTTPS via cURL.
- **Reference Protection:** Identification via `ObjectInfo` (`RS_REF:Key:ID`).

---

**Version:** 1.12.0 (High-Performance Safety Update)
**Status:** Gold Master

</details>
