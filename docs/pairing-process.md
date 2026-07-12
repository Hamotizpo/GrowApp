# GrowSafe V2 - Geräte Pairing Prozess

Dieses Dokument beschreibt Schritt für Schritt, wie ein frisch geflashter ESP32 mit dem Account eines Benutzers in der Web-App verknüpft wird.

## Der Ablauf aus Benutzersicht

1. **Firmware flashen:** Der ESP32 wird mit der aktuellsten Firmware geflasht.
2. **WLAN einrichten:** Der Nutzer verbindet sich mit dem Access Point des ESP32 (z.B. "GrowSafe Setup"), öffnet das lokale Portal (z.B. `192.168.4.1`) und gibt dort seine heimischen WLAN-Daten sowie die MQTT-Zugangsdaten (Server: `mqtt.soli-data-tech.com`, User, Passwort) ein.
3. **Neustart:** Der ESP32 startet neu und verbindet sich mit dem heimischen WLAN und dem MQTT-Broker.
4. **Pairing-Code:** Auf dem kleinen Display des ESP32 (oder im Serial Monitor) erscheint nun ein 6-stelliger **Pairing-Code** (z.B. `363981`).

## Der Ablauf in der App (Frontend)

1. **App öffnen:** Der Nutzer öffnet die GrowSafe Web-App und loggt sich in seinen Account ein (Firebase Auth).
2. **Gerät hinzufügen:** Der Nutzer klickt in der App auf "Neues Gerät hinzufügen".
3. **App sucht:** Die App (über `mqtt.js`) abonniert automatisch das Wildcard-Topic `uc2/v2/discovery/+/info`.
4. **Gerät sendet (Discovery Mode):** Da der ESP32 noch keine `userId` hat, sendet er alle 5 Sekunden ein "Hallo, ich bin hier"-Paket an das Topic `uc2/v2/discovery/{seine-MAC-Adresse}/info`. Dieses Paket enthält den Pairing-Code:
   ```json
   {
     "type": "discovery",
     "mac": "e3bf713c",
     "pairingCode": "363981",
     "model": "ESP32-D0WD"
   }
   ```
5. **Code abgleichen:** Die App fragt den Nutzer nach dem Code, der auf dem ESP32-Display steht. Die App gleicht diesen Code mit den Codes ab, die sie gerade über das Discovery-Topic empfängt.
6. **Kopplung (Das Herzstück):** 
   Stimmt der Code überein, kennt die App nun die MAC-Adresse des Geräts. Die App sendet einen Befehl an das Gerät, um ihm die `userId` des Nutzers mitzuteilen:
   - **Topic:** `uc2/v2/discovery/{mac-adresse}/cmd/serial`
   - **Befehl (Plain Text):** `set para network userId {aktuelle-user-id}`
7. **ESP32 speichert & wechselt:** Der ESP32 empfängt diesen Befehl, speichert die `userId` in seinem NVS (Flash-Speicher), ändert sofort seinen MQTT-Basispfad auf `uc2/v2/{aktuelle-user-id}/{mac-adresse}/` und startet den normalen Betrieb (Heartbeats, Deltas).
8. **App bestätigt:** Die App speichert in der eigenen Datenbank (Firebase Firestore), dass dieses Gerät nun dem Nutzer gehört (damit es beim nächsten Login sofort in der Liste auftaucht).

## Sicherheit
- Der Pairing-Code ändert sich nicht ständig, ist aber erforderlich, damit nicht jemand anders im gleichen MQTT-Netzwerk das Gerät versehentlich "kapert".
- Sobald die `userId` gesetzt ist, beendet der ESP32 den Discovery-Modus und sendet keine `/info` Pakete mehr.
