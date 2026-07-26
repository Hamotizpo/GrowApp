import React, { createContext, useContext, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';
import { db } from '../firebase';
import { collection, onSnapshot, doc, setDoc } from 'firebase/firestore';
import mqtt, { MqttClient } from 'mqtt';
import { telemetryDB } from '../services/telemetryDBService';

// Typical IoT state interface
export interface IoTState {
  sensors: any;
  actors: any;
  system: any;
  logs: any[];
  energy: {
    ina: any[];
    pzem: any[];
  };
  env: any[];
  telemetryHistory: any[]; // Unified history for advanced charting
}

export interface DiscoveredDevice {
  mac: string;
  pairingCode: string;
  model: string;
}

export interface IoTSyncContextType {
  state: IoTState;
  mqttClient: MqttClient | null;
  deviceId: string | null;
  isConnected: boolean;
  discoveredDevices: DiscoveredDevice[];
  sendCloudCommand: (cmd: string) => void;
  apiCall: (path: string, options?: any) => Promise<any>;
  loadHistory: (hours: number) => Promise<void>;
  pairDevice: (mac: string, code: string) => Promise<boolean>;
  addDeviceManually: (deviceId: string) => Promise<boolean>;
  userDevices: any[];
  switchDevice: (deviceId: string) => void;
}

const IoTSyncContext = createContext<IoTSyncContextType | undefined>(undefined);

// Backend-Anbindung. Broker/Port/User sind die Produktionswerte; das Passwort
// wird beim Server-Deploy aus backend.env injiziert (bleibt NICHT im Repo).
const GLOBAL_BROKER = "mqtt.soli-data-tech.com";
const GLOBAL_PORT = 8884;              // Mosquitto WSS (TLS)
const GLOBAL_USER = "webapp_client";
const GLOBAL_PASS = "";                // wird bei Deploy erzwungen (enforce-backend.py)
const HISTORY_API = "https://api.soli-data-tech.com";

export function IoTSyncProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [mqttClient, setMqttClient] = useState<MqttClient | null>(null);
  const clientRef = React.useRef<MqttClient | null>(null);
  const deviceIdRef = React.useRef<string | null>(null); // aktuelles Gerät (kein stale-closure)
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [userDevices, setUserDevices] = useState<any[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [state, setState] = useState<IoTState>({
    sensors: {},
    actors: {},
    system: {},
    logs: [],
    energy: {
      ina: [],
      pzem: []
    },
    env: [],
    telemetryHistory: []
  });

  useEffect(() => {
    if (!user) return;

    if (!db) {
      console.warn("Database not initialized, entering discovery mode as fallback.");
      connectToDevice({ id: "discovery" }, user.uid);
      return;
    }

    // 1. Listen to devices in Firestore
    const devicesRef = collection(db, "users", user.uid, "devices");
    const unsubscribe = onSnapshot(devicesRef, (snapshot) => {
      const devices: any[] = [];
      snapshot.forEach(doc => devices.push({ id: doc.id, ...doc.data() }));
      
      setUserDevices(devices);
      console.log("[REACT-CLOUD] Firestore Devices:", devices);
      
      if (devices.length > 0) {
        connectToDevice(devices[0], user.uid);
      } else {
        console.log("[REACT-CLOUD] No registered devices, entering discovery mode...");
        connectToDevice({ id: "discovery" }, user.uid);
      }
    });

    return () => {
      unsubscribe();
      if (clientRef.current) {
        clientRef.current.end();
        clientRef.current = null;
      }
    };
  }, [user]);

  const loadHistoryForDevice = async (uid: string, devId: string, hours: number) => {
    try {
      if (devId === "discovery") return;
      console.log(`[IoTSyncContext] Loading history covering ${hours}h via Node-RED API...`);
      
      const fetchField = async (field: string) => {
        const url = `https://api.soli-data-tech.com/api/history?deviceId=${devId}&field=${field}&range=-${hours}h`;
        const res = await fetch(url);
        if (res.ok) {
           const data = await res.json();
           console.log(`[Node-RED API Success] URL: ${url}`, data);
           return Array.isArray(data) ? data : [];
        }
        console.warn(`[Node-RED API Error] url: ${url}, status: ${res.status}`);
        return [];
      };

      const [tempData, humData, wattData] = await Promise.all([
        fetchField('temperature'),
        fetchField('humidity'),
        fetchField('watt')
      ]);

      console.log("================= [NODE-RED API RECEIVED DATA] =================");
      console.log(`[NODE-RED API] Total data points queried for Device: "${devId}" over the last ${hours}h`);
      console.log(`- Temperature (field: temperature): ${tempData.length} records`, tempData.slice(0, 5));
      console.log(`- Humidity (field: humidity): ${humData.length} records`, humData.slice(0, 5));
      console.log(`- Power Consumption (field: watt): ${wattData.length} records`, wattData.slice(0, 5));
      console.log("================================================================");

      const merged: Record<string, any> = {};
      
      const mergeData = (dataArray: any[], key: string) => {
          dataArray.forEach(item => {
              if(!item.timestamp) return;
              const ts = new Date(item.timestamp).getTime();
              if (!merged[ts]) merged[ts] = { ts };
              merged[ts][key] = item.value;
          });
      };
      
      mergeData(tempData, 't');
      mergeData(humData, 'h');
      mergeData(wattData, 'p_pzem');
      
      let formattedTele = Object.values(merged).sort((a: any, b: any) => a.ts - b.ts);
      console.log("[NODE-RED API] Merged & Formatted Telemetry History rows:", formattedTele.length, formattedTele.slice(0, 10));

      // Simple Downsampling for performance if there's too much data
      if (formattedTele.length > 10000) {
        const factor = Math.ceil(formattedTele.length / 10000);
        formattedTele = formattedTele.filter((_, idx) => idx % factor === 0);
      }

      setState(prev => {
        return {
          ...prev,
          telemetryHistory: formattedTele
        };
      });
    } catch(e: any) {
      console.error("[IoTSyncContext] Failed to load history from API:", e.message || e);
    }
  };

  const loadHistory = async (hours: number) => {
    if (user?.uid && deviceId) {
      await loadHistoryForDevice(user.uid, deviceId, hours);
    }
  };

  // Beim Laden/Verbinden die persistente Historie vom Server holen, damit Chart
  // und Logs nach einem Browser-Refresh NICHT leer sind (Daten liegen im Collector).
  const hydrateFromServer = async (devId: string) => {
    if (!devId || devId === "discovery") return;
    try {
      const [tempRes, humRes, logRes] = await Promise.all([
        fetch(`${HISTORY_API}/api/history?deviceId=${devId}&field=temperature&range=-24h`).then(r => r.ok ? r.json() : []),
        fetch(`${HISTORY_API}/api/history?deviceId=${devId}&field=humidity&range=-24h`).then(r => r.ok ? r.json() : []),
        fetch(`${HISTORY_API}/api/logs?deviceId=${devId}&limit=1000`).then(r => r.ok ? r.json() : []),
      ]);
      // Climate-Chart (env) aus Temp + Feuchte mergen: {x, t, h}
      const byTs: Record<number, any> = {};
      (Array.isArray(tempRes) ? tempRes : []).forEach((d: any) => {
        const x = new Date(d.timestamp).getTime();
        byTs[x] = { ...(byTs[x] || { x }), t: d.value };
      });
      (Array.isArray(humRes) ? humRes : []).forEach((d: any) => {
        const x = new Date(d.timestamp).getTime();
        byTs[x] = { ...(byTs[x] || { x }), h: d.value };
      });
      const env = Object.values(byTs).sort((a: any, b: any) => a.x - b.x);
      // Logs auf das UI-Format mappen (API liefert neueste zuerst -> passt zu state.logs)
      const logs = (Array.isArray(logRes) ? logRes : []).map((l: any, i: number) => ({
        id: 'hist_' + l.ts + '_' + i,
        ts: new Date((l.ts || 0) * 1000).toLocaleTimeString(),
        lvl: l.level, tag: l.tag, msg: l.msg,
      }));
      setState(prev => ({
        ...prev,
        env: env.length ? env : prev.env,
        // bereits eingetroffene Live-Logs oben behalten, persistente darunter
        logs: logs.length ? [...prev.logs, ...logs].slice(0, 1000) : prev.logs,
      }));
    } catch (e) {
      console.warn('[hydrateFromServer] fehlgeschlagen', e);
    }
  };

  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredDevice[]>([]);

  const connectToDevice = async (device: any, userId: string) => {
    if (clientRef.current) {
      if (deviceIdRef.current === device.id && clientRef.current.connected) return;
      clientRef.current.end();
      clientRef.current = null;
    }

    deviceIdRef.current = device.id;
    setDeviceId(device.id);
    
    // Preload state from Firestore cached device data
    if (device && device.id !== "discovery") {
      setState(prev => {
        const normalizedSensors = {
          ...prev.sensors,
          temperature: device.temperature !== undefined ? device.temperature : prev.sensors?.temperature,
          humidity: device.humidity !== undefined ? device.humidity : prev.sensors?.humidity,
          soil: device.soil !== undefined ? device.soil : prev.sensors?.soil,
          pwr: device.pwr !== undefined ? device.pwr : prev.sensors?.pwr,
          ina: device.ina !== undefined ? device.ina : prev.sensors?.ina,
          tankEmpty: device.tankEmpty !== undefined ? device.tankEmpty : prev.sensors?.tankEmpty,
          cabinetTemp: device.cabinetTemp !== undefined ? device.cabinetTemp : prev.sensors?.cabinetTemp,
          device: device.device || device.model || 'GrowSafe ESP32',
          ts: device.ts,
        };

        const env = device.env || {};
        const envConfig = {
          ...env,
          minTemperature: env.minTemperature ?? env.minTemp ?? env.tMin,
          maxTemperature: env.maxTemperature ?? env.maxTemp ?? env.tMax,
          criticalTemperature: env.criticalTemperature ?? env.criticalTemp ?? env.tCri ?? env.tCritic ?? env.criticalTemp,
          tempNightDiff: env.tempNightDiff ?? env.tNd ?? env.tempND ?? env.tempNd,
          
          minHumidity: env.minHumidity ?? env.minHumi ?? env.hMin,
          maxHumidity: env.maxHumidity ?? env.maxHumi ?? env.hMax,
          humidityNightDiff: env.humidityNightDiff ?? env.humiNightDiff ?? env.hNd ?? env.humidND ?? env.humidNd,

          dayStartTime: env.dayStartTime ?? env.dStart,
          nightStartTime: env.nightStartTime ?? env.nStart,

          soilAdcWet: env.soilAdcWet ?? env.wet,
          soilAdcMoist: env.soilAdcMoist ?? env.moist,
          soilAdcDry: env.soilAdcDry ?? env.dry,

          external_vent_fan: env.external_vent_fan ?? env.extVent,
          external_int_fan: env.external_int_fan ?? env.extInt,
          external_humidifier: env.external_humidifier ?? env.extHumi,
          external_heater: env.external_heater ?? env.extHeat
        };

        return {
          ...prev,
          sensors: normalizedSensors,
          actors: device.actors !== undefined ? device.actors : prev.actors,
          system: {
            ...prev.system,
            ...device,
            envConfig
          }
        };
      });

      // Initial preload: 1 hour (fallback to -1 later for all)
      await loadHistoryForDevice(userId, device.id, 1);
      hydrateFromServer(device.id); // Chart + Logs aus dem Collector vorladen (überlebt Refresh)
    }

    const broker = GLOBAL_BROKER; 
    const port = GLOBAL_PORT;
    const username = GLOBAL_USER;
    const password = GLOBAL_PASS;

    console.log(`[REACT-CLOUD] MQTT Connect: wss://${broker}:${port}/mqtt (ID: ${device.id})`);
    
    const options = {
      clientId: `web_ui_${Math.random().toString(16).substring(2, 10)}`,
      username: username,
      password: password,
      clean: true, 
      connectTimeout: 15000, 
      reconnectPeriod: 5000,
    };

    try {
      // Direkt aus dem Browser per WebSocket-TLS zum Mosquitto-WSS-Listener (8884)
      const protocol = broker.includes('://') ? '' : 'wss://';
      const url = `${protocol}${broker}:${port}/mqtt`;
      const client = mqtt.connect(url, options);
      clientRef.current = client;
      setMqttClient(client);

      client.on('connect', () => {
        console.log("[REACT-CLOUD] MQTT Connected");
        setIsConnected(true);
        if (device.id !== "discovery") {
            // Nur der private Nutzer-Kanal (kein TestUser-Fallback mehr)
            const baseUser = `uc2/v2/${userId}/${device.id}/#`;
            client.subscribe(baseUser, (err) => {
               if (err) console.error("Error subscribing to", baseUser, err);
               else console.log("Subscribed to", baseUser);
            });
        }
        
        // Always subscribe to Discovery, to find new unconfigured devices on the fly
        client.subscribe("uc2/v2/discovery/+/info");
      });

      client.on('message', (topic, message) => {
        const payload = message.toString();
        
        if (topic.endsWith('/status')) {
            setIsConnected(payload === 'online');
            return;
        }

        try {
          const data = JSON.parse(payload);
          handleMqttData(topic, data, userId);
        } catch (e) {
          if (topic.endsWith('/log') || topic.endsWith('/esp_log')) {
            handleLogData(payload, topic);
          }
        }
      });

      client.on('error', (err) => {
        console.error("[REACT-CLOUD] MQTT Error:", err);
        setIsConnected(false);
      });

    } catch (e) { console.error("[REACT-CLOUD] Connection failed:", e); }
  };

  const handleLogData = (payload: string, topic: string) => {
    const isEsp = topic.endsWith('esp_log');

    setState(prev => {
      const newLog = {
        id: 'live_' + Date.now() + Math.random(),
        ts: new Date().toLocaleTimeString(),
        lvl: 2,
        tag: isEsp ? 'ESP' : 'LOG',
        topic,
        msg: payload
      };
      const logs = [newLog, ...prev.logs].slice(0, 1000);
      return { ...prev, logs };
    });
  };

  const switchDevice = (newDeviceId: string) => {
    const device = userDevices.find(d => d.id === newDeviceId);
    if (device && user) {
      console.log("[REACT-CLOUD] Switching to device:", newDeviceId);
      connectToDevice(device, user.uid);
    } else {
      console.warn("[REACT-CLOUD] Could not switch to device:", newDeviceId, "- user or device not found");
    }
  };

  const addDeviceManually = async (deviceId: string): Promise<boolean> => {
    if (!user || !db) return false;
    try {
      console.log(`[REACT-CLOUD] Manually adding device ${deviceId} to user ${user.uid}`);
      await setDoc(doc(db, "users", user.uid, "devices", deviceId), {
        pairedAt: Date.now(),
        updatedVia: 'Manual_Add'
      }, { merge: true });
      return true;
    } catch (e) {
      console.error("Failed to add device manually", e);
      return false;
    }
  };

  const pairDevice = async (mac: string, code: string): Promise<boolean> => {
    const activeClient = clientRef.current;
    if (!activeClient || !activeClient.connected || !user || !db) {
      console.warn("MQTT client not connected or user/db null");
      return false;
    }
    
    // Verify code exists in discovered
    const target = discoveredDevices.find(d => d.mac === mac);
    if (!target) return false;
    
    if (target.pairingCode && String(target.pairingCode) !== code) {
      console.warn("Invalid pairing code");
      return false;
    }

    // Publish to the discovery serial CMD topic
    console.log(`[REACT-CLOUD] Pairing device ${mac} to user ${user.uid}`);
    activeClient.publish(`uc2/v2/discovery/${mac}/cmd/serial`, `pair ${user.uid} ${code}`, { qos: 1 });
    
    // Save to Firestore so we start connecting properly next reboot
    try {
      const deviceRef = doc(db, "users", user.uid, "devices", mac);
      await setDoc(deviceRef, { id: mac, model: target.model || "ESP32", pairedAt: Date.now() }, { merge: true });
      // Remove from discovered devices locally
      setDiscoveredDevices(prev => prev.filter(d => d.mac !== mac));
      return true;
    } catch (e) {
      console.error("Failed to commit device pairing to firestore", e);
      return false;
    }
  };

  const handleMqttData = (topic: string, data: any, userId: string) => {
    // 0. Provide unified Debug UI logging
    if (deviceId !== "discovery") {
      setState(prev => {
        const newLog = {
          id: 'mqtt_' + Date.now() + Math.random(),
          ts: new Date().toLocaleTimeString(),
          lvl: 3, // DEBUG
          tag: 'MQTT',
          topic,
          msg: JSON.stringify(data, null, 2)
        };
        const logs = [newLog, ...prev.logs].slice(0, 1000);
        return { ...prev, logs };
      });
    }

    // 0.1 Handle V2 Discovery Process
    if (topic.includes('/discovery/') && topic.endsWith('/info')) {
      console.log("[REACT-CLOUD] Discovery received:", topic, data);
      const macMatch = topic.match(/discovery\/([^\/]+)\/info/);
      const mac = macMatch ? macMatch[1] : data.mac;
      if (mac) {
        setDiscoveredDevices(prev => {
          if (prev.find(d => d.mac === mac)) return prev;
          return [...prev, { mac, pairingCode: data.pairingCode ? String(data.pairingCode) : '', model: data.model || 'Unknown' }];
        });
      }
      return;
    }

    const isTele = topic.endsWith('/tele');
    const isSensors = topic.endsWith('/tele/sensors') || (isTele && data.type === 'sensors');
    const isSystemInfo = topic.endsWith('/tele/system') || (isTele && data.type === 'systemInfo');
    const isActorsSummary = topic.endsWith('/state/actors');
    const isConfig = topic.endsWith('/config');
    const isLog = topic.endsWith('/log');

    if (isSensors) {
      // Normalize sensor data
      const normalizedData = {
        ...data,
        temperature: data.temperature ?? data.t,
        humidity: data.humidity ?? data.h
      };

      setState(prev => {
        const energy = { ...prev.energy };
        const now = Date.now();
        
        if (data.ina) energy.ina = [...energy.ina, { x: now, y: data.ina.p }].slice(-500);
        if (data.pwr) energy.pzem = [...energy.pzem, { x: now, y: data.pwr.p }].slice(-500);

        const envObj = { 
          x: now, 
          t: normalizedData.temperature !== undefined ? normalizedData.temperature : null, 
          h: normalizedData.humidity !== undefined ? normalizedData.humidity : null
        };
        const env = [...prev.env, envObj].slice(-500);
        
        // Comprehensive history for Data Explorer
        const historyEntry = {
          ts: now,
          t: normalizedData.temperature,
          h: normalizedData.humidity,
          p_pzem: data.pwr?.p ?? data.pzem?.p,
          p_ina: data.ina?.p,
          v: data.pwr?.v ?? data.ina?.v,
          a: data.pwr?.a ?? data.ina?.a
        };
        const telemetryHistory = [...(prev.telemetryHistory || []), historyEntry].slice(-1000);

        return { ...prev, sensors: normalizedData, energy, env, telemetryHistory };
      });
    } else if (isSystemInfo) {
      setState(prev => ({ ...prev, system: { ...prev.system, ...data } }));
      
      // Extract nested configs if present
      if (data.mqttConfig) {
        // Special handling if we need to store them elsewhere, but usually they just live in system state
      }
    } else if (isActorsSummary) {
      setState(prev => {
        const currentActors = prev.actors || {};
        const incomingActors = data.actors || {};
        const nextActors = { ...currentActors };
        
        Object.keys(incomingActors).forEach(actName => {
          nextActors[actName] = { ...(nextActors[actName] || {}), ...incomingActors[actName] };
        });

        return { ...prev, actors: nextActors };
      });
    } else if (isConfig) {
      setState(prev => {
        const nextActors = { ...prev.actors };
        if (data.actors) {
          Object.keys(data.actors).forEach(actName => {
            nextActors[actName] = { ...(nextActors[actName] || {}), settings: data.actors[actName] };
          });
        }
        
        // Handle legacy fallbacks for env config
        const env = data.env || {};
        const envConfig = {
          ...env,
          // Temperature
          minTemperature: env.minTemperature ?? env.minTemp ?? env.tMin,
          maxTemperature: env.maxTemperature ?? env.maxTemp ?? env.tMax,
          criticalTemperature: env.criticalTemperature ?? env.criticalTemp ?? env.tCri ?? env.tCritic ?? env.criticalTemp,
          tempNightDiff: env.tempNightDiff ?? env.tNd ?? env.tempND ?? env.tempNd,
          
          // Humidity
          minHumidity: env.minHumidity ?? env.minHumi ?? env.hMin,
          maxHumidity: env.maxHumidity ?? env.maxHumi ?? env.hMax,
          humidityNightDiff: env.humidityNightDiff ?? env.humiNightDiff ?? env.hNd ?? env.humidND ?? env.humidNd,

          // Times
          dayStartTime: env.dayStartTime ?? env.dStart,
          nightStartTime: env.nightStartTime ?? env.nStart,

          // Soil (Soil ADC)
          soilAdcWet: env.soilAdcWet ?? env.wet,
          soilAdcMoist: env.soilAdcMoist ?? env.moist,
          soilAdcDry: env.soilAdcDry ?? env.dry,

          // External Actors (if renamed or simplified)
          external_vent_fan: env.external_vent_fan ?? env.extVent,
          external_int_fan: env.external_int_fan ?? env.extInt,
          external_humidifier: env.external_humidifier ?? env.extHumi,
          external_heater: env.external_heater ?? env.extHeat
        };

        return { 
          ...prev, 
          system: { ...prev.system, envConfig },
          actors: nextActors
        };
      });
    } else if (isLog || data.msg || data.ts) {
       handleLogData(JSON.stringify(data), topic);
    }
  };

  const sendCloudCommand = (cmd: string) => {
    const activeClient = clientRef.current;
    if (!activeClient || !activeClient.connected) return;
    if (deviceId === "discovery") return;
    const baseV2 = `uc2/v2/${user?.uid}/${deviceId}`;
    console.log(`[MQTT] Publishing to ${baseV2}/cmd/serial: ${cmd}`);
    activeClient.publish(`${baseV2}/cmd/serial`, cmd, { qos: 1 });
  };

  /**
   * Unified API Call that delegates to MQTT in cloud mode
   * and Fetch in local mode (not fully implemented here but follows the pattern)
   */
  const apiCall = async (path: string, options: any = {}) => {
    const method = options.method || 'GET';
    const body = options.body;

    if (method === 'GET') {
      // Return state from memory for GETs in cloud mode
      // This is a naive implementation, real apps might need to wait for data
      return {}; 
    }

    // Convert API path and body to a serial-style command for MQTT
    let cmd = "";
    const params = body instanceof URLSearchParams 
      ? Object.fromEntries(body) 
      : (typeof body === 'string' ? Object.fromEntries(new URLSearchParams(body)) : body || {});
    
    if (path.includes('controlActor')) {
      cmd = `set pwm ${params.actor} ${params.state}`;
    } else if (path.includes('addTimeEntry')) {
      cmd = `set time ${params.actor} ${params.pwm} ${params.time} ${params.days}`;
    } else if (path.includes('setInterval')) {
      cmd = `set inter ${params.actor} ${params.on} ${params.off} ${params.start} ${params.end} ${params.days}`;
    } else if (path.includes('addImpulse')) {
      cmd = `set impuls ${params.actor} ${params.duration}`;
    } else if (path.includes('setSoftStart')) {
      const en = params.enable === "1" || params.enable === 1 ? "on" : "off";
      cmd = `set soft ${params.actor} ${en} ${params.duration}`;
    } else if (path.includes('setActorLimits')) {
      cmd = `set limits ${params.actor} ${params.min_threshold} ${params.max_cap}`;
      
      const baseV2 = `uc2/v2/${user?.uid}/${deviceId}`;
      if (mqttClient && mqttClient.connected) {
        // Option to additionally publish as a dedicated config JSON payload
        const limitsPayload = JSON.stringify({
          actor: params.actor,
          min_threshold: params.min_threshold,
          max_cap: params.max_cap,
          min: params.min_threshold,
          max: params.max_cap
        });
        mqttClient.publish(`${baseV2}/config/limits`, limitsPayload, { qos: 1 });
      }
    } else if (path.includes('setParameter')) {
      const target = params.target;
      const param = params.param;
      const value = params.value;
      
      // Map to legacy handleParameterCommand structure: set para [target] [param] [value]
      // ESP32 Handle: (target="min", param="temp"), (target="max", param="temp"), etc.
      let mappedTarget = target;
      let mappedParam = param;

      if (param === 'minTemperature') { mappedTarget = 'min'; mappedParam = 'temp'; }
      else if (param === 'maxTemperature') { mappedTarget = 'max'; mappedParam = 'temp'; }
      else if (param === 'criticalTemperature') { mappedTarget = 'critic'; mappedParam = 'temp'; }
      else if (param === 'tempNightDiff') { mappedTarget = 'nightdif'; mappedParam = 'temp'; }
      else if (param === 'minHumidity') { mappedTarget = 'min'; mappedParam = 'humid'; }
      else if (param === 'maxHumidity') { mappedTarget = 'max'; mappedParam = 'humid'; }
      else if (param === 'humidityNightDiff') { mappedTarget = 'nightdif'; mappedParam = 'humid'; }
      
      cmd = `set para ${mappedTarget} ${mappedParam} ${value}`;
    } else if (path.includes('setDayStart')) {
      cmd = `set daystart x ${params.time}`;
    } else if (path.includes('setNightStart')) {
      cmd = `set nightstart x ${params.time}`;
    } else if (path.includes('deleteControl') || path.includes('resetActor')) {
      const action = params.action || 'clear';
      const index = params.index !== undefined ? params.index : '';
      // Correct legacy order: cont [action] [actor] [index]
      cmd = `cont ${action} ${params.actor} ${index}`;
    } else if (path.includes('restart')) {
      cmd = "restart";
    }

    if (cmd) {
      if (mqttClient && mqttClient.connected) {
        sendCloudCommand(cmd);
      } else {
        console.warn("Device is offline. Command not sent to cloud:", cmd);
      }
      return { status: 'sent', cmd };
    }
    
    throw new Error(`No mapping for path: ${path}`);
  };

  return (
    <IoTSyncContext.Provider value={{ state, mqttClient, deviceId, isConnected, discoveredDevices, sendCloudCommand, apiCall, loadHistory, pairDevice, addDeviceManually, userDevices, switchDevice } as any}>
      {children}
    </IoTSyncContext.Provider>
  );
}

export function useIoTSync() {
  const context = useContext(IoTSyncContext);
  if (context === undefined) {
    throw new Error('useIoTSync must be used within a IoTSyncProvider');
  }
  return context;
}
