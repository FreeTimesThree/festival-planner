# Architektur – Helferplanung (Beta)

## Überblick

Die App ist ein modularer Monolith: ein Nuxt-Prozess mit klaren Schichten und Modulgrenzen, ohne getrennte Dienste. Wird später ein Modul ausgelagert, sind die Grenzen schon vorhanden. Fachliche Regeln, Datenmodell, Rollen und Datenschutz stehen im [Konzept](https://claude.ai/artifact/TS5R2qiR3cuY6toS1AfW1x); dieses Dokument beschreibt nur den Aufbau des Codes.

- **Trennung nach Fachgebiet**: Jedes Fachgebiet (Identität, Events, Slots, Stationen, Anmeldungen, Messaging, Pool, Jobs) ist ein eigenes Modul.
- **Trennung nach Rolle**: Die API ist nach Rollen in getrennte Pfade geteilt, die auf unterschiedlichen Ebenen geschützt sind.
- **Fachlogik ohne HTTP**: Services kennen weder Routen noch Cookies und sind einzeln testbar.
- **Ein Prozess, eine PostgreSQL-Datenbank**: Uberspace stellt PostgreSQL bereit, die App braucht darüber hinaus keine weitere Infrastruktur. Node und PostgreSQL teilen sich die Grenzen des Uberspace-Accounts (laut Changelog je Asteroid begrenzt bei RAM und CPU), deshalb bleibt der Verbindungspool klein.

## Verzeichnisstruktur

Der Server ist nach Rolle (api), Querschnitt (middleware) und Fachgebiet (modules) geschnitten, die gemeinsamen Typen liegen in `shared/`.

```
server/
  api/
    auth/       öffentlich: Code anfordern, Code prüfen, Abmelden
    me/         jede Sitzung: Profil, eigene Sitzungen, Push-Geräte, Pool-Zustimmung
    helper/events/[eventId]/...    jedes Mitglied: Slots ansehen, an- und abmelden, Posteingang
    manager/events/[eventId]/...   Manager: Slots, Stationen, Besetzung, Umbuchen, Nachrichten
    owner/events/[eventId]/...     Owner: Status, Archivieren, Löschen, Helferpool
    platform/...                   Plattform-Admin: Allowlist
  middleware/   Sitzung laden, Rollenprüfung nach Pfadpräfix
  modules/      Fachlogik ohne HTTP
    identity  events  slots  stations  assignments  messaging  pool  jobs
shared/         Zod-Schemas und Typen für API und Oberfläche
pages/
  helper/  manager/  owner/
```

## Schichten und Rollen-APIs

Routen sind dünn, die Fachlogik liegt in Services, und das Pfadpräfix einer Route bestimmt, wer sie aufrufen darf.

- **Schichten**: Eine Route prüft die Eingabe mit Zod, übergibt den Akteur (Person, Event, Rolle) an einen Service und gibt das Ergebnis zurück. Services in `modules/` kennen kein HTTP und bekommen die Datenbank-Transaktion übergeben. So lassen sie sich ohne Server gegen eine echte PostgreSQL-Instanz testen (PGlite im Prozess oder ein Testcontainer).
- **Kernregel in einer Transaktion**: Die Kapazitäts- und Überschneidungsprüfung der Anmeldung liegt im Modul `assignments` und läuft als eine einzige Transaktion.
- **Explizite Sperre**: PostgreSQL verhindert mit der Standard-Isolation nicht, dass zwei gleichzeitige Anmeldungen beide "ein Platz frei" lesen und beide einfügen. Deshalb sperrt die Transaktion die Besetzungszeile (`SELECT ... FOR UPDATE` auf `station_slot`), bevor sie zählt. Die Alternative `SERIALIZABLE` mit Wiederholung wurde verworfen, weil sie Wiederholungslogik braucht. Für Springer gibt es keine Besetzungszeile und keine Sperre, weil dort keine Kapazitätsgrenze gilt.
- **Überschneidung in der Datenbank**: Die Regel "nie in zwei überlappenden Slots" soll ein Ausschluss-Constraint auf `assignment` erzwingen (Zeitbereich pro Person, Erweiterung `btree_gist`). Dazu wird der Zeitbereich des Slots auf die Anmeldung kopiert und muss mitgezogen werden, wenn ein Manager einen Slot verschiebt. Ob `btree_gist` auf Uberspace verfügbar ist, ist **noch zu prüfen**; ohne die Erweiterung prüft der Service die Überschneidung unter einer Sperre auf der Personenzeile.
- **Default-Deny**: Eine Middleware verlangt für alles außer `auth` eine gültige Sitzung. Eine neue Route kann nicht versehentlich offen sein.
- **Prüfung pro Präfix**: `helper/` verlangt die Mitgliedschaft im Event und betrifft immer nur die eigene Person. `manager/` verlangt zusätzlich das Manager-Kennzeichen, `owner/` das Owner-Kennzeichen, `platform/` den Plattform-Admin. Der Owner ist immer auch Manager, und jeder Manager ist auch Helfer.
- **Handler-Wrapper**: Pro Rolle gibt es einen Wrapper (`defineManagerHandler` und so weiter), damit die Prüfung im Code der Route sichtbar ist und nicht nur in der Middleware steht.
- **Sperre ab Slotbeginn** gilt nur auf dem Helfer-Weg. Über `manager/` bleibt alles jederzeit änderbar. Der Server prüft die Slot-Startzeit, nicht die Oberfläche.

### Schichtenmodell

Von oben nach unten ruft jede Schicht nur die direkt darunterliegende auf. Die Module sprechen untereinander nur über ihre `index.ts` und den Eventbus.

```plantuml
@startuml
top to bottom direction
skinparam shadowing false
skinparam defaultFontName sans-serif
skinparam rectangle {
  RoundCorners 8
}
skinparam ArrowColor #555555

rectangle "**1  Browser / PWA** (Gerät des Nutzers)" as L1 #E8F0FE {
  rectangle "Pages\nhelper / manager / owner" as pages
  rectangle "Composables pro Fachmodul\n(typisierte API-Aufrufe)" as comp
  rectangle "Service Worker\n(Push, letzter Stand)" as sw
}

rectangle "**2  Middleware** (Nitro)\nSitzung laden · Default-Deny · Origin-Prüfung · Rollenprüfung nach Pfadpräfix" as L2 #F1F8E9

rectangle "**3  API nach Rolle**\n/auth · /me · /helper · /manager · /owner · /platform\nZod-Prüfung · Handler-Wrapper · dünne Routen" as L3 #F1F8E9

rectangle "**4  Services / Fachmodule** (ohne HTTP)\nidentity · events · slots · stations · assignments · messaging · pool · jobs" as L4 #F1F8E9

rectangle "Eventbus\n(im Prozess, nach Commit)" as bus #FFFDE7
rectangle "Kanäle\nPosteingang · Web Push · E-Mail" as ch #FFFDE7

rectangle "**5  Zugriffsschicht**\nDrizzle ORM + pg · Transaktionen · Zeilensperren" as L5 #F1F8E9

database "**6  PostgreSQL** (Uberspace)" as L6 #FFF8E1

cloud "Push-Dienste\nder OS-Hersteller" as push #F3E5F5
cloud "SMTP\n(Uberspace)" as smtp #F3E5F5

rectangle "shared/ · Zod-Schemas und Typen (Browser und Server)" as shared #ECEFF1

pages -down-> comp
L1 -down-> L2 : HTTPS
L2 -down-> L3
L3 -down-> L4
L4 -down-> L5
L5 -down-> L6

L4 <-right-> bus : Ereignisse
L4 -down-> ch : messaging
ch -down-> push
ch -down-> smtp
push .up.> sw : Push

L1 -[hidden]right- shared
L3 -[hidden]right- shared
@enduml
```

## Aufbau eines Moduls

Innerhalb eines Moduls trennen vier Ordner nach Aufgabe. Ob ein Modul alle vier braucht, wird pro Modul entschieden: `assignments`, `messaging` und `identity` haben genug Logik dafür, überwiegend einfache Module wie `stations`, `pool` oder `jobs` bleiben flach, bis ihre Logik wächst.

```
server/modules/assignments/
  index.ts        öffentliche Schnittstelle des Moduls (re-exportiert aus inbound)
  inbound/        was das Modul anbietet: Funktionen für die Routen, Abonnenten auf Ereignisse des Eventbus
  service/        Anwendungsfälle (z. B. Anmelden), besitzen die Transaktion
  entities/       Typen und reine Regeln, ohne Datenbank und ohne Seiteneffekte
  outbound/       was das Modul ruft: Drizzle-Abfragen, Kanäle (Mail, Push), Ereignisse senden
```

- **Abhängigkeitsrichtung**: `inbound` ruft `service`, `service` nutzt `entities` und `outbound`, `outbound` nutzt `entities`. Nichts greift in die andere Richtung. Die Lint-Regel (z. B. `eslint-plugin-boundaries`) erzwingt das auch innerhalb eines Moduls.
- **Name `service` statt `controller`**: In Nuxt und Nitro verbindet man Controller mit der HTTP-Route. Unsere Routen in `server/api` sind dünn und enthalten keine Fachlogik.
- **Entities funktional**: Typen und reine Funktionen (z. B. Phase eines Slots ableiten, Überschneidung finden), keine Klassen. Die Zeilentypen werden aus dem Drizzle-Schema abgeleitet; ein Mapping kommt erst dazu, wenn eine Form wirklich abweicht. Reine Funktionen, die auch die Oberfläche braucht, liegen in `shared/`.
- **Transaktion gehört dem Service**: Der Service entscheidet, wann eine Transaktion beginnt und ob sie bestätigt oder zurückgerollt wird (`db.transaction(async (tx) => ...)`: normales Ende ist Commit, ein Fehler ist Rollback). Die Funktionen in `outbound` bekommen die Transaktion als Parameter und arbeiten nur innerhalb dieser Klammer, nie auf einer globalen Verbindung. Ereignisse für den Eventbus werden erst nach dem Commit gesendet.
- **Eventbus**: Ereignisse senden ist `outbound`, Ereignisse abonnieren ist `inbound`.

## Modulgrenzen und Eventbus

Ein Modul kennt von den anderen nur deren öffentliche Schnittstelle, und Folgen über Modulgrenzen laufen über Ereignisse.

- **Öffentliche Schnittstelle**: Ein Modul importiert aus einem anderen nur dessen `index.ts`, nie interne Dateien. Das wird mit einer Lint-Regel erzwungen (z. B. `eslint-plugin-boundaries`).
- **Eventbus im Prozess**: Ein kleiner Bus im Speicher verbindet die Module. `assignments` meldet "Besetzung unter `required` gefallen" oder "Manager hat umgebucht", `messaging` abonniert das und benachrichtigt Manager bzw. Helfer. Das Besetzungsmodul weiß damit nichts vom Messaging.
- **Transaktionsgrenze**: Ereignisse werden erst nach dem Commit der Transaktion verteilt, damit keine Nachricht für eine zurückgerollte Änderung rausgeht.
- **Auslagern später**: Zieht ein Modul in einen eigenen Dienst um, ersetzt eine Nachrichtenschlange den Eventbus, und die Modulschnittstelle bleibt gleich.

## Sitzungen und Sicherheit

Die Sitzung steht in einer eigenen Tabelle und lässt sich einzeln beenden, weil das Cookie nur ein Zufallstoken enthält.

- **Tabelle `session`**: Gespeichert wird der Hash eines Zufallstokens, Person und Zeitpunkt der letzten Aktivität. Im Cookie liegt nur das Token (`HttpOnly`, `Secure`, `SameSite=Lax`).
- **Einzeln widerrufbar**: Ein Manager kann eine einzelne Sitzung beenden, zum Beispiel bei einem verlorenen Handy. Eine rein verschlüsselte Cookie-Sitzung ohne Zustand auf dem Server könnte das nicht.
- **Gültigkeit**: 30 Tage ab der letzten Interaktion. Der Zeitstempel wird höchstens stündlich aktualisiert, damit nicht jeder Klick einen Schreibzugriff auslöst.
- **Rotation**: Die Sitzungs-ID wird beim Login erneuert.
- **Kein Access-/Refresh-Token-Paar**: Es ist nicht nötig, solange Oberfläche, API und PWA vom selben Ursprung kommen.
- **CSRF**: `SameSite` und eine Origin-Prüfung bei schreibenden Aufrufen genügen.
- **Codes**: 6 Stellen, wenige Minuten gültig, einmal verwendbar, nach wenigen Fehlversuchen gesperrt; die Anforderung neuer Codes ist pro Adresse und IP begrenzt.

## Hintergrundjobs und Oberfläche

Zeitgesteuerte Aufgaben liegen in einem eigenen Modul, die Oberfläche spiegelt die Rollen der API.

- **Modul `jobs`**: Mailwarteschlange mit Rate-Limit (Einladungen werden gestaffelt versendet), Löschlauf nach der Archivierung eines Events, Ablauf des Helferpools nach 24 Monaten und Push-Versand.
- **Pages nach Rolle**: `pages/helper/`, `pages/manager/` und `pages/owner/` spiegeln die API-Präfixe.
- **Composables pro Fachmodul**: Jedes Composable kapselt die typisierten API-Aufrufe seines Moduls. Die Zod-Schemas aus `shared/` dienen sowohl der Prüfung auf dem Server als auch den Formularen.
- **Nuxt-Layers** lohnen sich erst, wenn ein zweites Frontend dazukommt.

**Datum und Zeit**: Eine zentrale Komponente für Datum, Uhrzeit sowie Datum mit Uhrzeit wird überall verwendet, damit Eingabe und Prüfung gleich laufen. Gespeichert wird in UTC, angezeigt wird in Europe/Berlin (siehe Konzept). Eigene Tests decken die Zeitumstellung im März und Oktober, Mitternachtsübergänge und ein Ende vor dem Start ab.

Offen: Wie Hintergrundjobs auf Uberspace laufen (dauerhafter Worker oder Cronjob), ist noch nicht geklärt und steht im [Konzept](https://claude.ai/artifact/TS5R2qiR3cuY6toS1AfW1x) unter den offenen Punkten.

## Entscheidungen

### Web-App (PWA) statt Flutter oder nativer App

Vorläufige Entscheidung vom 8. November 2026, nach der Beta zu überprüfen.

**Entscheidung**: Die Oberfläche ist eine Nuxt/Vue-Web-App, installierbar als PWA. Der Nachrichtenversand liegt hinter einer Kanalschnittstelle (Posteingang, Web Push, E-Mail, später nativer Push), damit der Rest der App nicht davon abhängt, wie eine Nachricht ankommt. Bei Bedarf kommt später eine Capacitor-Hülle um dieselbe Web-App.

**Dafür spricht**

- Verteilung per Mail-Link und Code, ohne Store-Suche und ohne Installation aus einem Store.
- Die Planung am Laptop ist mit HTML, Nuxt UI und Tastaturbedienung besser umsetzbar als mit einer Zeichenfläche wie bei Flutter im Browser.
- Ein Stack mit gemeinsamen Zod-Schemas für Server und Oberfläche; Updates erscheinen ohne Prüfung durch die Stores.
- Keine Entwicklerkonten und keine Review-Runden.

**Nachteile, die wir bewusst annehmen**

- Web Push auf dem iPhone funktioniert nur nach dem Hinzufügen zum Home-Bildschirm und mit Erlaubnis per Tipp; es gibt keinen automatischen Installationshinweis.
- Die Zustellung von Pushes ist nicht garantiert.
- Weniger Integration ins Betriebssystem (kein Widget, kaum Hintergrundfunktionen).
- Die Möglichkeiten hängen davon ab, wie Apple Web-Apps behandelt.

**Gegenmaßnahmen**

- Eine geführte Installationsanleitung in der App, wenn sie im iOS-Browser läuft.
- Wichtige Mitteilungen stehen immer auch im Posteingang und gehen per E-Mail raus.
- Vorschlag: persönliches Kalender-Abo (ICS) für die eigenen Schichten als Betriebssystem-Integration ohne native App.

**Wann wir neu entscheiden**

- Schaffen in der Beta zu viele Helfer die Installation nicht oder bleiben Pushes aus, kommt die Capacitor-Hülle für nativen Push und Store-Auftritt, ohne die Oberfläche neu zu schreiben.
- Flutter wäre eine Neuentwicklung der gesamten Oberfläche und käme nur in Frage, wenn Funktionen wie Kamera, Standort oder Schreiben ohne Netz nötig werden.
- Kosten der nativen Variante (Stand Mitte 2026): Apple Developer Program 99 US-Dollar pro Jahr, Google Play einmalig 25 US-Dollar; neue private Google-Konten brauchen vor der Produktion einen Test mit mindestens 12 Testern über 14 Tage.

**Ergänzung vom 8. November 2026: Push ist im Eventbetrieb essentiell.**

- Das gibt dem Nachteil "Zustellung nicht garantiert" mehr Gewicht. Es spricht nicht für Flutter, aber dafür, Push früh und mit echten Geräten zu prüfen.
- Vor jedem Event bekommt jeder Helfer einen Test-Push, und der Status "Push aktiv" ist für Manager pro Helfer sichtbar.
- Beta-Kriterium: Kommen die Pushes auf mehreren iPhones und Android-Geräten nicht zuverlässig an, wird die Capacitor-Hülle vor dem ersten echten Event gebaut, nicht danach.
- Die Kanalschnittstelle (Posteingang, Web Push, E-Mail) bleibt Voraussetzung, damit ein nativer Kanal später ohne Umbau dazukommt.
