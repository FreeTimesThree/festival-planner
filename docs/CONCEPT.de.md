# Helferplanung – Konzept (Beta)

[English version](./CONCEPT.md)

## Überblick und Ziele

Die App ersetzt Excel-Listen und WhatsApp-Gruppen bei der Planung eines Events mit vielen Helfern. Erstes Beispiel ist ein Bike-Festival in Freiburg im Breisgau.

- **Manager** planen Slots, Stationen und Besetzung und sehen jederzeit, wo Helfer fehlen.
- **Helfer** melden sich selbst an, sehen ihren Tagesplan und bekommen Nachrichten, auch wenn das Handy in der Tasche steckt (installierbare PWA mit Web Push).
- **No Tracking, keine Werbung**: keine Analytics, keine Drittanbieter-Karten oder -Schriften, Logs ohne personenbezogene IP-Adressen, Daten bleiben in der EU.
- **Günstig im Betrieb**: ein kleiner Node-Prozess mit PostgreSQL auf Uberspace, E-Mail-Versand über dessen SMTP.

Beta-Rahmen: Das Datenmodell ist von Anfang an mehrmandantenfähig (Event-ID in jeder Tabelle). Events anlegen dürfen vorerst nur Personen auf einer Allowlist, die der Plattform-Admin pflegt. Ein Limit für aktive Events pro Owner gibt es in der Beta nicht, es kommt erst nach der Beta. Später kann die Allowlist durch eine offene Registrierung mit Rate-Limit ersetzt werden, ohne dass sich das Modell ändert. Die Oberfläche ist zunächst nur auf Deutsch, mit i18n-Struktur für spätere Sprachen.

## Rollen und Rechte

Es gibt vier Rollen. Plattform-Admin gilt für die ganze Installation, die anderen drei gelten pro Event, und eine Person kann in verschiedenen Events verschiedene Rollen haben.

| Rolle | Gilt für | Darf |
| --- | --- | --- |
| Plattform-Admin | ganze Plattform | Allowlist der Owner pflegen |
| Owner | ein Event | Event anlegen, archivieren, löschen; alles, was ein Manager darf; Helferpool nutzen |
| Manager | ein Event | Eventdaten, Slots, Stationen und Besetzung ändern; Manager-E-Mails und Helfer-E-Mails verwalten; Helfer jederzeit umbuchen oder entfernen; Nachrichten senden; Sitzungen beenden |
| Helfer | ein Event | sich anmelden, ändern, abmelden (bis Slotbeginn); Posteingang; Nachrichten an Manager oder eigene Station |

Der Owner ist immer auch Manager, und jeder Manager ist zugleich Helfer: Er kann sich wie jeder andere in Slots an Stationen eintragen und steht dann in der Besetzung. Trägt er sich als Springer ein, wird er dort als Springer geführt, trägt er sich an einer Station ein, zählt er dort als Helfer dieser Station. Für die Liste "noch nicht eingetragen" und die Erinnerungen gibt es keine Ausnahme. Manager und Helfer werden über E-Mail-Adressen eingeladen und melden sich ohne Passwort an.

## Event und Slots

Ein Event hat nur Start und Ende. Alles andere sind Slots, und die Phase eines Slots ergibt sich aus seiner Lage.

- **Slot**: Zeitfenster mit Name, Start und Ende. Manager legen Slots jederzeit an, vor, während und nach dem Event.
- **Phase als abgeleitetes Label**: Beginnt ein Slot vor dem Eventstart, heißt er *Aufbau*. Endet er nach dem Eventende, heißt er *Abbau*. Liegt er dazwischen, heißt er *Event*. Überlappungen (Aufbau bis in den Eventstart, Abbau ab dem letzten Tag) brauchen keine Pflege von Phasenzeiten. Verschiebt ein Manager Start oder Ende, ändern sich nur die Labels, nichts wird ungültig.
- **Eingabeprüfung**: Geprüft wird nur, dass das Ende nach dem Start liegt. Eine Höchstlänge oder weitere Plausibilitätsregeln für Slots gibt es nicht; der Manager, der den Slot anlegt, verantwortet ihn.
- **Zeitzone**: fest Europe/Berlin, in einer einzigen Konstante. Zeiten werden als UTC in `timestamptz`-Spalten gespeichert (nie als `timestamp` ohne Zeitzone) und in Eventzeit angezeigt, damit Zeitzonen später ohne Datenmigration nachrüstbar sind.

**Event-Status** (gespeichert): `concept`, `ongoing`, `archived`.

| Status | Bedeutung |
| --- | --- |
| `concept` | Manager richten Slots, Stationen und Besetzung ein; Helfer können eingeladen werden, sehen aber noch keine Anmeldung |
| `ongoing` | offen für Helfer: Anmeldung, Änderung und Abmeldung bis Slotbeginn |
| `archived` | nur lesbar; die Löschfrist läuft; nur der Owner löst das aus |

`ongoing` heißt "offen für Helfer", nicht "das Event läuft gerade". Ob das Event läuft oder vorbei ist, wird aus Start und Ende abgeleitet. Zurück von `ongoing` auf `concept` geht nur, solange es keine Anmeldungen gibt.

## Stationen und Besetzung

Die Zahl der benötigten Helfer hängt an der Kombination aus Station und Slot, nicht an der Station allein.

- **Station**: gehört zum Event, nicht zu einer Phase, und hat einen Namen sowie eine optionale Ortsbeschreibung als Freitext ("Eingang Nord", "Wiese hinter der Halle"). OpenStreetMap-Links kommen später; Karten mit eingebetteten Kacheln gibt es nicht, weil sie die IP jedes Helfers an Dritte schicken würden.
- **Besetzung** (`station_slot`): legt fest, wie viele Helfer eine Station in einem Slot braucht. `required` ist Pflicht, ohne Zahl lässt sich die Station in dem Slot nicht freigeben. Eine leere Zelle heißt: Die Station wird in diesem Slot nicht besetzt, dort kann sich niemand anmelden.
- **Kein Standardwert** pro Station; die Zahl wird für jede Zelle von Hand eingegeben.
- **Abkürzungen** in der Manager-Matrix: eine Zahl für eine Station in mehreren Slots setzen (Zeile füllen) und die Besetzung eines Slots auf andere Slots kopieren.
- **Änderung im Betrieb**: Manager können die Zahl jederzeit ändern. Liegt sie unter der Zahl der Eingetragenen, wird niemand ausgetragen; die Zelle erscheint als überbesetzt, und der Manager entscheidet.

Beispiel für die Matrix (Zahl = benötigte Helfer):

| Station | Sa vormittags | Sa nachmittags | So vormittags |
| --- | --- | --- | --- |
| Bar | 4 | 6 | 2 |
| Fahrradparkplatz | 2 | 2 |  |
| Kasse |  | 3 | 3 |

**Reserve** (`max`) ist nicht Teil der ersten Version und wird bei Bedarf später ergänzt. Bis dahin ist `required` die einzige Zahl pro Station und Slot, und sie ist Pflicht.

## Anmeldung und Springer

Ein Helfer hat pro Slot genau eine Anmeldung, entweder an einer Station oder als Springer.

- **Springer ist eine eingebaute Station** in jedem Slot: immer vorhanden, ohne Kapazitätsgrenze, von Managern weder anlegbar noch löschbar. Wählt ein Helfer einen Slot und alle Stationen sind voll, wählt er Springer. Die Springer-Liste pro Slot ergibt sich aus den Anmeldungen.
- **Keine impliziten Springer.** Ein Helfer wählt zuerst einen Slot und trägt sich dann in diesem Slot an genau einer Station oder als Springer ein. Eine Anmeldung ohne Station gibt es nicht, einen "nicht zugewiesenen" Zustand innerhalb eines Slots ebenfalls nicht. "Nicht eingetragen" ist daher kein Zustand einer Anmeldung, sondern die Liste der Event-Mitglieder, die in einem Slot keine Anmeldung haben (auch wer noch nie einen Slot gewählt hat). Manager sehen diese Liste pro Slot und können daraus jederzeit eine Erinnerung verschicken.
- **Keine Warteliste.** Ist eine Station voll, schlägt die Anmeldung fehl; die App bietet andere Stationen im selben Slot oder Springer an.
- **Keine Überschneidung**: Ein Helfer kann nie in zwei Slots eingetragen sein, deren Zeiten sich überlappen. Das gilt für Selbstanmeldung und Manager-Zuweisung. Die Oberfläche soll Überschneidungen vorher erkennen, aber maßgeblich ist der Server: Er lehnt die Anmeldung ab und nennt in der Fehlermeldung den kollidierenden Slot (Name, Zeit, Station). Kapazitäts- und Überschneidungsprüfung laufen in derselben Transaktion, damit zwei gleichzeitige Anmeldungen nicht den letzten Platz doppelt vergeben.
- **Ändern durch Helfer**: Helfer können ihre Anmeldung bis zum Beginn des Slots selbst ändern oder zurückziehen, auch wenn ein Manager sie zugewiesen hat. Ab Slotbeginn ist das gesperrt; der Server prüft das anhand der Startzeit, nicht die App.
- **Eingriffe durch Manager** sind jederzeit möglich, auch in laufenden und vergangenen Slots: Helfer entfernen, andere eintragen, einen Springer auf eine Station setzen. Die Überschneidungsregel gilt weiter; ist der Helfer woanders eingetragen, muss er dort erst entfernt werden. Das Überschreiten einer Besetzung ist mit Bestätigung möglich. Betroffene Helfer bekommen eine Nachricht.
- **Unterbesetzung**: Fällt die Besetzung einer Station in einem Slot unter `required`, werden alle Manager einmalig informiert (Station, Slot, wie viele fehlen, wer abgesprungen ist, wie viele Springer in dem Slot verfügbar sind). Weitere Absagen bei schon unterbesetzter Station lösen keine neue Nachricht aus.
- **Änderungsprotokoll**: Jede Änderung an Anmeldungen wird mit Zeitpunkt und Urheber gespeichert (Helfer selbst oder Manager).

Nicht im Umfang: Die Rolle "zusätzlicher Helfer an einer Station" (zusätzlich zur Pflichtbesetzung) ist für später vorgemerkt.

## Messaging

Nachrichten sind einzelne Mitteilungen ohne Antwortkette; eine Antwort ist eine neue Nachricht.

- **Richtungen**: Manager senden an eine Zielgruppe (eine Station, alle eines Tages, alle). Helfer senden an die Manager oder an ihre eigene Station, aber nur, wenn sie dort im aktuellen oder kommenden Slot eingetragen sind ("Umleitung in der Stadtmitte, komme 10 Minuten später").
- **Kontextfelder** an jeder Nachricht, alle optional: Absender, Station, Slot. Die App füllt sie meist selbst (Station und Slot des Helfers). Bei Managern kommt die Zielart (Station, Tag, alle) dazu.
- **Empfängereinträge**: Pro Empfänger gibt es einen eigenen Eintrag mit Gelesen-Status, daraus entstehen Ungelesen-Zähler und individuelles Ausblenden.
- **Filter**: Manager und Helfer filtern den Posteingang nach Absender, Station, Slot und ungelesen/gelesen; Manager zusätzlich nach Zielart und im Protokoll des Events.
- **Zustellung**: Eintrag im Posteingang der App plus Web Push. E-Mail nur für wichtige Fälle (Zuweisung oder Entfernung durch einen Manager, Erinnerungen) und als Tageszusammenfassung für Manager, nicht pro Absage.
- **Moderation**: Manager können einzelne Nachrichten löschen. Alle Nachrichten gehören zum Event und werden nach der Löschfrist entfernt.

Web Push läuft über den Push-Dienst des Browser- bzw. Betriebssystemherstellers; der Inhalt ist verschlüsselt. Auf dem iPhone funktioniert Push nur bei einer auf den Home-Bildschirm installierten PWA, die Berechtigung muss in der App angefragt werden. Die Einladungs-Mail erklärt das kurz. Wichtige Mitteilungen stehen deshalb immer auch im Posteingang.

**Push ist im Eventbetrieb essentiell.** Vorschlag für die Absicherung: Helfer aktivieren Push beim ersten Login und können sich jederzeit eine Test-Nachricht schicken. Manager sehen pro Helfer, ob Push aktiv ist, und können Helfer ohne aktives Push gezielt per E-Mail anschreiben. Dringliche Mitteilungen stehen zusätzlich immer im Posteingang. Vor dem ersten echten Event werden die Pushes in der Beta auf mehreren iPhones und Android-Geräten getestet.

## Oberfläche und UX

Die Oberfläche ist sauber und funktional, und die Bedienung hat Priorität vor dem Aussehen.

- **Mobile first, Desktop für die Planung**: Entwickelt wird zuerst für das Smartphone. Die großen Planungs- und Verwaltungsfunktionen (Slots, Stationen, Besetzungsmatrix, Manager-Übersichten) müssen auch am Laptop gut aussehen und gut bedienbar sein. Typischer Ablauf: Planung am Laptop, Kontrolle während des Events am Smartphone.
- **Barrierefreiheit bewusst schlanker**: Screenreader-Unterstützung ist kein Ziel, weil blinde Helfer kaum zu erwarten sind. Kontraste und Schriftgrößen werden eingehalten.
- **Vorschlag für die Mindestwerte**: Kontrast mindestens 4,5 zu 1 für Text (WCAG AA), Fließtext nicht kleiner als 16 Pixel, Tippflächen mindestens 44 Pixel hoch. Das hilft im Alltag mehr als bei jeder Prüfung: Draußen bei Sonne, mit nassen oder behandschuhten Händen entscheidet das über die Lesbarkeit.
- **Ablauf für Helfer**: Der Helfer meldet sich an der App an, wählt einen Tag und sieht die verfügbaren Slots dieses Tages. Er wählt einen Slot und trägt sich dort an einer Station oder als Springer ein. Die Startseite kann zusätzlich "Heute" und den nächsten eigenen Slot mit Station und Ort zeigen.
- **Vorschlag für die Besetzungsmatrix**: Am Laptop ist sie eine Tabelle aus Stationen und Slots. Auf dem Smartphone wird daraus eine Liste pro Slot mit der Ist- und Soll-Besetzung je Station, weil eine breite Matrix dort nicht lesbar ist.
- **Datum und Uhrzeit müssen einfach funktionieren**: Datumseingaben mit und ohne Uhrzeit sind in der App zentral, besonders beim Anlegen von Slots durch Manager. Alle Zeiten sind 24-Stunden-Zeiten im deutschen Format, AM/PM gibt es nicht.
- **Slot-Eingabe für Manager (Entwurf, wird noch durchdacht)**: Der Tag wird aus den Tagen des Events gewählt (mit den Aufbau- und Abbautagen davor und danach), die Uhrzeit wird getippt ("14:30" oder "1430"). Liegt das Ende vor dem Start, wird der Folgetag vorgeschlagen. Schnelltasten für die Dauer (plus 30 Minuten, plus 1 Stunde, plus 4 Stunden), der zuletzt benutzte Tag bleibt beim nächsten Slot voreingestellt, und Slots lassen sich auf andere Tage kopieren. Eine Vorschau zeigt Dauer und Phase (Aufbau, Event, Abbau). Das ist keine Eingabe für Helfer.

## Login und Sitzungen

Die Anmeldung läuft ohne Passwort über die E-Mail-Adresse; die Adresse ist die Identität.

- **Code als Hauptweg**: Die Mail enthält einen 6-stelligen Code und einen Link. Der Helfer installiert die PWA, öffnet sie, gibt seine Adresse und den Code ein. Das ist nötig, weil eine installierte PWA auf dem iPhone einen eigenen Speicher hat, getrennt von Safari: Ein im Browser geöffneter Link meldet die App nicht an. Der Link bleibt als Ergänzung für alle, die im Browser arbeiten.
- **Sicherheit der Codes**: wenige Minuten gültig, einmal verwendbar, nach wenigen Fehlversuchen gesperrt. Link-Tracking beim Mailversand ist aus.
- **Sitzung**: serverseitig, gültig 30 Tage ab der letzten Interaktion und bei jeder Nutzung verlängert (der Zeitstempel wird höchstens stündlich aktualisiert). Eine empfangene Push-Nachricht zählt nicht als Interaktion. Danach fordert der Helfer selbst einen neuen Code an.
- **Sitzungen beenden**: Manager können einzelne Sitzungen beenden, zum Beispiel bei einem verlorenen Handy.
- **Namen**: Manager geben nur E-Mail-Adressen ein. Der Helfer trägt beim ersten Login seinen Namen selbst ein; bis dahin zeigen die Manager-Ansichten die Adresse.
- **Kein OAuth/OpenID Connect**: Anmeldung über Google oder Apple würde jeden Login über Dritte leiten, nicht jeder Helfer hat ein solches Konto, und ein eigener Identitätsanbieter lohnt sich nur bei mehreren Anwendungen mit gemeinsamem Login.
- **Später möglich**: Passkeys als optionale zweite Anmeldeart. Dafür speichert das Datenmodell mehrere Anmeldeverfahren pro Person (Tabelle `credential`).

## Datenschutz und Helferpool

Personendaten eines Events werden nach der Archivierung automatisch gelöscht; nur wer ausdrücklich zustimmt, bleibt in einem Pool des Owners.

- **Löschfrist**: Archiviert der Owner ein Event, sind alle Personendaten nach einer festen Frist (Vorschlag: 30 Tage) gelöscht, also Anmeldungen, Nachrichten, Sitzungen und Helferdaten. Übrig bleibt nur eine anonyme Statistik (Anzahl Slots, Helfer, Besetzungsgrad).
- **Konto selbst löschen**: Helfer können ihr Konto jederzeit selbst löschen.
- **Helferpool mit Einwilligung**: Im Helfer-Profil und in der Einladungs-Mail steht ein Häkchen "Ich möchte nächstes Jahr wieder angefragt werden", standardmäßig aus. Nur wer zugestimmt hat, bleibt mit E-Mail-Adresse und Name in einem Pool des Owners. Aus dem Pool kann der Owner im nächsten Event "Helfer vom Vorjahr einladen" wählen; die Einladung enthält einen Link zum Austritt.
- **Widerruf und Höchstdauer**: Die Zustimmung ist jederzeit widerrufbar, dann ist der Eintrag sofort gelöscht. Der Pool hat eine Höchstdauer von 24 Monaten nach dem letzten Event; danach wird der Eintrag automatisch entfernt.
- **Verantwortlicher**: Der Pool gehört dem Owner, der das Event angelegt hat, nicht der Plattform. Manager des Vorjahres haben keinen Zugriff, wenn das nicht ausdrücklich gewünscht wird. Für die Datenschutzerklärung der Beta sollte das mit jemandem geklärt werden, der sich mit der DSGVO auskennt.

## Datenmodell

Jede eventbezogene Tabelle trägt die Event-ID, damit Daten verschiedener Events strikt getrennt bleiben und jede Abfrage nach Event filtert.

| Tabelle | Wichtige Felder | Regeln |
| --- | --- | --- |
| `owner_allowlist` | E-Mail | nur diese Adressen dürfen Events anlegen (Beta) |
| `person` | E-Mail, Name (leer bis zum ersten Login) | E-Mail eindeutig |
| `credential` | Person, Art (E-Mail-Code, später Passkey) | mehrere Verfahren pro Person möglich |
| `session` | Person, zuletzt aktiv | 30 Tage nach letzter Interaktion; von Managern beendbar |
| `event` | Owner, Name, Start, Ende, Status | Status `concept`, `ongoing`, `archived` |
| `membership` | Event, Person, Manager-Kennzeichen, Owner-Kennzeichen | je Event und Person eindeutig; jedes Mitglied ist Helfer, Manager und Owner sind zusätzliche Kennzeichen |
| `slot` | Event, Name, Start, Ende | Ende nach Start; Phase wird abgeleitet, nicht gespeichert |
| `station` | Event, Name, Ortsbeschreibung (Text), Art (normal oder Springer) | pro Event wird automatisch genau eine Springer-Station angelegt |
| `station_slot` | Station, Slot, `required` | je Station und Slot eindeutig; `required` Pflicht; entfällt für Springer |
| `assignment` | Event, Slot, Person, Station, Zeitbereich (Kopie vom Slot) | je Person und Slot eindeutig; keine Überschneidung (Ausschluss-Constraint, wenn `btree_gist` verfügbar); Kapazität gegen `required` in einer Transaktion mit Zeilensperre auf `station_slot` geprüft |
| `assignment_log` | Anmeldung, Aktion, Zeitpunkt, Urheber | jede Änderung wird protokolliert |
| `message` | Event, Absender, Zielart, Station, Slot, Text, Zeitpunkt | Station und Slot optional |
| `message_recipient` | Nachricht, Person, gelesen am, ausgeblendet | pro Empfänger ein Eintrag |
| `push_subscription` | Person, Gerät, Endpunkt und Schlüssel | pro Gerät ein Eintrag |
| `helper_pool` | Owner, E-Mail, Name, Zustimmung am, letzte Teilnahme | nur mit Einwilligung; nach 24 Monaten gelöscht |

## Architektur

Der technische Aufbau steht im eigenen Dokument [Architektur – Helferplanung (Beta)](./ARCHITECTURE.de.md): ein modularer Monolith in einem Nuxt-Prozess, die API nach Rollen getrennt (Helfer, Manager, Owner, Plattform), Sitzungen mit eigenem Token, ein Eventbus zwischen den Fachmodulen und ein Modul für Hintergrundjobs.

## Hosting und Stack

Die App läuft als ein Node-Prozess mit der von Uberspace bereitgestellten PostgreSQL-Datenbank; das klassische Strato-PHP-Paket scheidet aus, weil dort kein dauerhaft laufender Prozess möglich ist.

| Baustein | Entscheidung | Anmerkung |
| --- | --- | --- |
| Hosting | Uberspace (laut Angabe 6 €, 9 € oder 12 € pro Monat nach Wunsch) | Node-Prozesse, IPs in Logs anonymisiert; Umzug auf einen VPS (Hetzner, netcup, ca. 4–6 €) später ohne Umbau möglich |
| Framework | Nuxt (Vue 3, TypeScript) mit Nitro als API-Schicht | Sessions, Rollenprüfung und Routen im selben Projekt |
| Datenbank | PostgreSQL (von Uberspace) | echte Nebenläufigkeit für die Kapazitätsprüfung (Zeilensperren) und Zeitbereiche mit Ausschluss-Constraints für Überschneidungen; lokal per Container, Tests mit PGlite oder Testcontainer; Treiber `pg` (node-postgres, wegen Type-Parsern pro Abfrage) und Version vor dem Start gegen Uberspace prüfen; `btree_gist` noch zu prüfen |
| Datenzugriff | Drizzle ORM mit `drizzle-kit` für SQL-Migrationen | Schema in TypeScript, Migrationen als eingecheckte SQL-Dateien; `FOR UPDATE` und Ausschluss-Constraints notfalls als rohes SQL |
| PWA | Vite-PWA-Plugin im Modus `injectManifest` | eigener Service Worker mit Push-Handler; offline nur Anzeige des zuletzt geladenen Stands, kein Schreiben ohne Netz |
| Push | `web-push` mit VAPID-Schlüsseln | Subscription pro Gerät |
| E-Mail | SMTP von Uberspace, hinter einer eigenen Schnittstelle | Ausweichlösungen siehe "Alternativen für den Mailversand" (Brevo, Mailjet, Scaleway TEM); Link-Tracking aus |
| Sprache | Deutsch, i18n-Struktur von Anfang an | Französisch später nur über Übersetzungsdateien |

Das Uberspace-SMTP erlaubt höchstens 60 Mails pro Stunde und Account bei höchstens 25 MB pro Mail. Eine Einladungswelle an 300 Helfer dauert damit etwa fünf Stunden, und Login-Codes teilen sich dasselbe Limit mit Einladungen, Erinnerungen und Manager-Mails. Wie die Mails damit versendet werden (Vorrang für Login-Codes, zweiter Versandweg wie Brevo, E-Mail nur für Wichtiges), ist noch zu entscheiden. Zwei Dinge vor dem Start klären: die Folgen dieses Limits und die Zustellbarkeit der Login-Mails mit SPF, DKIM und DMARC, getestet bei Gmail, Outlook und GMX/web.de. Einladungen laufen über eine kleine Warteschlange mit Rate-Limit, damit eine Einladungswelle an mehrere hundert Helfer kein Limit reißt.

### Alternativen für den Mailversand

Nicht entschieden. Die Angaben stammen aus Suchergebnissen und Dritt-Seiten (Stand November 2026) und sind nicht auf den Anbieterseiten geprüft; vor einer Entscheidung Preise, Limits und den Auftragsverarbeitungsvertrag dort nachlesen. Alle drei bieten SMTP-Relay, alle brauchen SPF, DKIM und DMARC auf unserer Domain.

| | Brevo (Frankreich) | Mailjet (Sinch) | Scaleway TEM (Frankreich) |
| --- | --- | --- | --- |
| Gratis | 300 Mails pro Tag, 9.000 pro Monat; das Limit gilt für alle Mails zusammen; im Gratis-Tarif laut einer Quelle mit Brevo-Logo | 200 Mails pro Tag, 6.000 pro Monat | 300 Mails einmalig pro Organisation |
| Danach | Starter ab 9 $ pro Monat, laut einer Quelle ohne Tageslimit | Starter 9 $ pro Monat für 8.000 Mails, kein Tageslimit | 0,25 € pro 1.000 Mails, kein Abo; neues Projekt startet mit 10.000 Mails pro Monat, mehr nach Support-Anfrage mit geprüftem Zahlungsmittel und Identität |
| Datenschutz | Hosting in Frankreich und Deutschland (OVH) und Belgien (Google Cloud); AV-Vertrag Teil der AGB; Unterauftragsverarbeiter außerhalb der EU möglich (z. B. Cloudflare) | Daten laut Mailjet in Frankfurt und Belgien bei Google Cloud; AV-Vertrag vorhanden; Standardvertragsklauseln für Drittländer; Kritik wegen US-Hyperscaler (CLOUD Act) | Standort und AV-Vertrag nicht geprüft |

Folgen für uns:

- Im Gratis-Tarif reichen Brevo und Mailjet für Login-Codes, eine Einladungswelle an 300 Helfer sprengt aber das Tageslimit und verdrängt die Codes.
- Scaleway hat laut den Quellen kein Tageslimit und kostet für 300 Mails etwa 8 Cent, braucht aber ein verifiziertes Konto.
- Auch beim Uberspace-SMTP selbst ist vielleicht etwas möglich (Limit auf Anfrage erhöhen); der Support wird gefragt.

Verworfen: Login-Codes per SMS-Gateway statt per Mail. Dagegen spricht, dass Helfer nur per E-Mail-Adresse eingeladen werden und wir ihre Telefonnummer gar nicht haben; sie müsste zusätzlich erhoben werden (mehr Personendaten, ein weiterer Drittanbieter, Kosten pro SMS). Das ändert die Identität (die E-Mail-Adresse), und der Code müsste vor dem ersten Login an eine unbekannte Nummer gehen.

## Offene Punkte und Reihenfolge

Drei Fragen sind noch nicht entschieden oder nicht verifiziert.

- [ ] **Sendelimit des Uberspace-SMTP (60 Mails pro Stunde und Account)**: Versandstrategie entscheiden (Vorrang für Login-Codes, ggf. zweiter Versandweg für Einladungen) und die Zustellbarkeit der Login-Mails testen. Dazu klären, wie die Hintergrundjobs (Mailwarteschlange, Löschlauf) auf Uberspace laufen: als dauerhafter Worker oder per Cronjob.
- [ ] **PostgreSQL auf Uberspace**: Version, Zugriff und die Erweiterung `btree_gist` prüfen (Überschneidungs-Constraint), außerdem die RAM- und CPU-Grenzen des Accounts, die sich Node und Datenbank teilen.
- [ ] **Datenschutz**: Verantwortlichkeit für den Helferpool und die Datenschutzerklärung der Beta mit jemandem klären, der sich mit der DSGVO auskennt.

Vorgeschlagene Reihenfolge der Umsetzung:

1. Datenmodell und Prüfregeln (Slots, Überschneidung, Kapazität als Transaktion)
2. Login per E-Mail-Code, Sitzungen und Rollen, Allowlist für Owner
3. Manager-Bereich: Event, Slots, Stationen, Besetzungsmatrix
4. Helfer-Bereich: Slot wählen, anmelden, Springer, Tagesübersicht; Manager-Eingriffe und Änderungsprotokoll
5. Messaging, Posteingang und Web Push; Benachrichtigung bei Unterbesetzung
6. Archivieren, Löschlauf und Helferpool; Backup der Datenbank (`pg_dump`); die Uberspace-Sicherung läuft nur täglich, daher vor dem Event zusätzlich ein eigener Dump

Später vorgemerkt: Limit aktiver Events pro Owner (nach der Beta), optionale Reserve über der Pflichtbesetzung (max), zusätzlicher Helfer an einer Station, optionaler Knopf "Springer für alle offenen Slots", OpenStreetMap-Links an Stationen, Passkeys, Französisch, Zeitzonen pro Event.
