import React, { useState, useEffect } from 'react';
import { useIoTSync } from '../context/IoTSyncContext';
import { motion } from 'framer-motion';
import { Settings, Cpu, HardDrive, Wifi, WifiOff, RefreshCw, PowerOff, Cloud, ShieldCheck, Info, Save } from 'lucide-react';
import { cn } from '../lib/utils';
import { db } from '../firebase';
import { doc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';

export default function IoTSystem() {
  const { state, sendCloudCommand, deviceId, discoveredDevices, pairDevice, userDevices, switchDevice, addDeviceManually } = useIoTSync();
  const { user } = useAuth();
  
  const [isAddingDevice, setIsAddingDevice] = useState(false);
  const [addMode, setAddMode] = useState<'discovery' | 'manual'>('discovery');
  const [pairingCodeInput, setPairingCodeInput] = useState('');
  const [manualIdInput, setManualIdInput] = useState('');
  const [pairingMac, setPairingMac] = useState<string | null>(null);
  const [inlineCodeInput, setInlineCodeInput] = useState('');
  
  const handleStartPairing = () => {
    setIsAddingDevice(true);
    setPairingCodeInput('');
    setManualIdInput('');
    setAddMode('discovery');
  };

  const handleManualAddSubmit = async () => {
    if (!manualIdInput.trim()) {
       alert("Bitte Geräte-ID eingeben");
       return;
    }
    const success = await addDeviceManually(manualIdInput.trim());
    if (success) {
       alert(`✅ Gerät ${manualIdInput} wurde hinzugefügt.`);
       setIsAddingDevice(false);
       setManualIdInput('');
    } else {
       alert('❌ Fehler beim Hinzufügen (ID ungültig oder Netzwerkfehler).');
    }
  };

  const handlePairingSubmit = async () => {
    if (pairingCodeInput.length !== 6) {
      alert('Der Code muss 6-stellig sein.');
      return;
    }

    const deviceMatch = discoveredDevices.find(d => String(d.pairingCode) === pairingCodeInput);

    if (deviceMatch) {
      const success = await pairDevice(deviceMatch.mac, pairingCodeInput);
      if (success) {
        alert(`✅ Pairing erfolgreich! Der ESP32 (${deviceMatch.mac}) speichert die Daten und startet neu.`);
        setIsAddingDevice(false);
      } else {
        alert('❌ Pairing fehlgeschlagen.');
      }
    } else {
      alert('❌ Kein Gerät mit diesem Code im "Discovery Mode" gefunden. Bitte überprüfe den Code oder warte kurz (das Gerät funkt alle 5 Sekunden).');
    }
  };
  const { system } = state;
  
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  
  const [mqttHost, setMqttHost] = useState('');
  const [mqttPort, setMqttPort] = useState('1883');
  const [mqttUser, setMqttUser] = useState('');
  const [mqttPassword, setMqttPassword] = useState('');

  // Snychronize settings from the incoming device system state
  useEffect(() => {
    if (system?.wifiConfig?.ssid && !ssid) {
      setSsid(system.wifiConfig.ssid);
    }
  }, [system?.wifiConfig?.ssid]);

  useEffect(() => {
    if (system?.mqttConfig) {
      if (!mqttHost && system.mqttConfig.host) setMqttHost(system.mqttConfig.host);
      if (!mqttUser && system.mqttConfig.user) setMqttUser(system.mqttConfig.user);
      if (system.mqttConfig.port && mqttPort === '1883') setMqttPort(String(system.mqttConfig.port));
    }
  }, [system?.mqttConfig]);

  const handleRestart = () => {
    if (confirm("Wirklich neu starten?")) {
      sendCloudCommand('restart');
    }
  };

  const handleWifiSave = () => {
    if (ssid) {
      sendCloudCommand(`set wifi ${ssid} ${password}`);
      alert("WiFi Konfiguration gesendet. ESP startet ggf. neu.");
    }
  };
  
  const handleMqttSave = async () => {
    if (mqttHost) {
      sendCloudCommand(`set mqtt ${mqttHost} ${mqttPort} ${mqttUser} ${mqttPassword}`);
      
      // Also update Firestore so the Web UI follows the device to the new broker
      if (user && deviceId && deviceId !== 'discovery') {
        try {
          const deviceRef = doc(db, 'users', user.uid, 'devices', deviceId);
          await updateDoc(deviceRef, {
            mqttHost: mqttHost,
            mqttPort: parseInt(mqttPort) || 1883,
            mqttUser: mqttUser,
            mqttPassword: mqttPassword
          });
          alert("MQTT Konfiguration an ESP gesendet.\nDatenbank wurde ebenfalls aktualisiert. Das Web-Interface verbindet sich nun mit dem neuen Broker.");
        } catch (e) {
          console.error("Failed to update firestore:", e);
          alert("MQTT Konfiguration an ESP gesendet.\nFehler beim Speichern in der Datenbank. Bitte Seite neu laden.");
        }
      } else {
        alert("MQTT Konfiguration an ESP gesendet.");
      }
    }
  };

  const fmtBytes = (v: number) => {
    if (v == null || isNaN(v)) return '–';
    const units = ['B','KB','MB','GB'];
    let u = 0; let n = Number(v);
    while (n >= 1024 && u < units.length-1) { n/=1024; u++; }
    return `${n.toFixed(u===0?0:1)} ${units[u]}`;
  };

  const [activeTab, setActiveTab] = useState<'hardware' | 'network' | 'mqtt'>('hardware');

  return (
    <div className="flex-1 p-4 md:p-8 z-10 flex flex-col h-full overflow-y-scroll overflow-x-hidden w-full max-w-7xl mx-auto custom-scrollbar">
      <header className="mb-6 md:mb-8">
        <h1 className="text-2xl md:text-3xl font-display font-bold text-white tracking-tight flex items-center gap-3">
          <div className="p-2 bg-slate-500/10 rounded-xl text-slate-400">
            <Settings className="w-6 h-6" />
          </div>
          System Settings
        </h1>
        <p className="text-muted-color text-sm mt-2">Hardware information and network configuration.</p>
        
        {/* Sub-tabs header */}
        <div className="mt-8 flex gap-2 overflow-x-auto custom-scrollbar pb-2">
          {['hardware', 'network', 'mqtt'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab as any)}
              className={cn(
                "px-5 py-2.5 rounded-xl text-sm font-bold tracking-widest uppercase transition-colors whitespace-nowrap",
                activeTab === tab ? "bg-white/10 text-white border border-white/10" : "text-muted-color hover:bg-white/5 hover:text-slate-300"
              )}
            >
              {tab}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1">
        
        {activeTab === 'hardware' && (
        <motion.div 
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-card-bg/80 backdrop-blur-xl border border-white/5 p-6 rounded-[24px] shadow-2xl flex flex-col max-w-4xl"
        >
          <div className="flex items-center gap-2 mb-6">
            <Cpu className="w-5 h-5 text-emerald-400" />
            <h3 className="text-sm font-bold text-white tracking-widest uppercase">System Information</h3>
          </div>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-6 text-sm flex-1 bg-black/20 rounded-[20px] p-5 border border-white/5">
            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Uptime</div>
              <div className="font-mono text-white">{system?.uptime_s || '–'} s</div>
            </div>

            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Reset Reason</div>
              <div className="font-mono text-amber-400 flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" />{system?.reset_reason || '–'} <span className="text-muted-color text-[10px]">(Code {system?.reset_reason_code || '-'})</span></div>
              <div className="font-mono text-white/50 text-[10px] mt-0.5">{system?.reset_detail || '–'}</div>
            </div>

            <div className="sm:col-span-2 my-2 border-t border-white/5" />

            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Chip</div>
              <div className="font-mono text-white flex items-center gap-1.5"><Cpu className="w-3 h-3" />{system?.chip_model || '–'} <span className="text-muted-color text-[10px]">(Rev {system?.chip_revision || '–'})</span></div>
            </div>
            
            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">CPU Freq</div>
              <div className="font-mono text-white">{system?.cpu_freq_mhz || '-'} MHz</div>
            </div>

            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">SDK</div>
              <div className="font-mono text-white truncate max-w-[150px]" title={system?.sdk_version || '–'}>{system?.sdk_version || '–'}</div>
            </div>
            
            <div>
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Build</div>
              <div className="font-mono text-white">{system?.build_date || ''} <span className="text-muted-color">{system?.build_time || ''}</span></div>
            </div>

            <div className="sm:col-span-2 my-2 border-t border-white/5" />
            
            <div className="sm:col-span-2">
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1 flex items-center gap-1.5"><HardDrive className="w-3.5 h-3.5" /> Memory</div>
              <div className="grid grid-cols-2 gap-4 mt-2">
                <div className="bg-white/5 p-2 px-3 rounded-lg flex flex-col">
                  <span className="text-[10px] text-emerald-400/70 font-bold tracking-widest">Heap (Free / Total)</span>
                  <span className="font-mono text-white text-xs">{fmtBytes(system?.heap_free)} / {fmtBytes(system?.heap_total)}</span>
                </div>
                <div className="bg-white/5 p-2 px-3 rounded-lg flex flex-col">
                  <span className="text-[10px] text-blue-400/70 font-bold tracking-widest">PSRAM (Free / Total)</span>
                  <span className="font-mono text-white text-xs">{system?.psram_found ? `${fmtBytes(system?.psram_free)} / ${fmtBytes(system?.psram_total)}` : 'N/A'}</span>
                </div>
                <div className="bg-white/5 p-2 px-3 rounded-lg flex flex-col">
                  <span className="text-[10px] text-amber-400/70 font-bold tracking-widest">Flash (Size / Sketch)</span>
                  <span className="font-mono text-white text-xs">{fmtBytes(system?.flash_size)} / {fmtBytes(system?.sketch_size)}</span>
                </div>
                <div className="bg-white/5 p-2 px-3 rounded-lg flex flex-col">
                  <span className="text-[10px] text-purple-400/70 font-bold tracking-widest">SPIFFS (Used / Total)</span>
                  <span className="font-mono text-white text-xs">{fmtBytes(system?.spiffs_used)} / {fmtBytes(system?.spiffs_total)}</span>
                </div>
              </div>
            </div>

            <div className="sm:col-span-2 my-2 border-t border-white/5" />

            <div className="sm:col-span-2">
              <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Network (STA)</div>
              <div className="font-mono flex items-center gap-2">
                {system?.wifi_connected ? (
                 <>
                   <Wifi className="w-4 h-4 text-emerald-400" />
                   <span className="text-emerald-400">{system?.wifi_ssid}</span>
                   <span className="text-muted-color text-[10px] ml-2">RSSI: {system?.wifi_rssi} dBm</span>
                 </>
                ) : (
                  <><Wifi className="w-4 h-4 text-slate-500" /><span className="text-slate-500">Disconnected</span></>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 flex gap-3 flex-wrap">
            <button 
              onClick={handleRestart}
              className="flex items-center gap-2 bg-white/5 hover:bg-white/10 text-white rounded-xl px-5 py-2.5 transition-colors text-sm font-bold border border-white/10"
            >
              <RefreshCw className="w-4 h-4" />
              Restart Device
            </button>
            <button 
              className="flex items-center gap-2 text-red-400 border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 rounded-xl px-5 py-2.5 transition-colors text-sm font-bold"
            >
              <PowerOff className="w-4 h-4" />
              Factory Reset
            </button>
          </div>
        </motion.div>
        )}

        {/* Network config */}
        {activeTab === 'network' && (
          <div className="flex flex-col gap-6 max-w-2xl">
            {/* New Device Pairing Section */}
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-blue-500/10 border border-blue-500/30 p-6 rounded-[24px]"
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-blue-400 flex items-center gap-2">
                  <Wifi className="w-5 h-5 animate-pulse" /> GrowSafe Geräte
                </h2>
                {!isAddingDevice && (
                  <button
                    onClick={handleStartPairing}
                    className="px-4 py-2 bg-blue-500 hover:bg-blue-400 text-black rounded-xl text-sm font-bold transition-colors shadow-lg shadow-blue-500/20"
                  >
                    Neues Gerät hinzufügen
                  </button>
                )}
              </div>

              {isAddingDevice ? (
                <div className="bg-black/40 border border-white/10 rounded-2xl p-6 mt-4">
                  <div className="flex border-b border-white/10 mb-6 gap-6">
                    <button 
                      className={cn("pb-3 text-sm font-bold uppercase tracking-wider transition-colors border-b-2", addMode === 'discovery' ? 'border-blue-500 text-blue-400' : 'border-transparent text-white/50 hover:text-white')}
                      onClick={() => setAddMode('discovery')}
                    >
                      Discovery Setup
                    </button>
                    <button 
                      className={cn("pb-3 text-sm font-bold uppercase tracking-wider transition-colors border-b-2", addMode === 'manual' ? 'border-blue-500 text-blue-400' : 'border-transparent text-white/50 hover:text-white')}
                      onClick={() => setAddMode('manual')}
                    >
                      Manuell einfügen
                    </button>
                  </div>

                  {addMode === 'discovery' ? (
                    <div>
                      <h3 className="text-lg font-bold text-white mb-2">Gerät koppeln</h3>
                      <p className="text-sm text-blue-200/70 mb-6">
                        Bitte gib den 6-stelligen Code ein, der auf dem Gerät (oder im Serial Monitor) steht. Die App gleicht diesen Code automatisch mit den sich im Netzwerk befindenden Geräten ab.
                      </p>
                      
                      <div className="flex flex-col md:flex-row gap-4 items-center">
                        <input 
                          type="text" 
                          placeholder="z.B. 363981" 
                          value={pairingCodeInput}
                          onChange={e => setPairingCodeInput(e.target.value)}
                          className="bg-black/60 border border-white/20 rounded-xl px-6 py-3 text-white placeholder-white/30 outline-none w-full md:w-48 font-mono text-xl text-center focus:border-blue-500 transition-colors"
                          maxLength={6}
                        />
                        <button 
                          onClick={handlePairingSubmit}
                          className="px-8 py-3 bg-blue-500 hover:bg-blue-400 text-black font-bold rounded-xl transition-colors cursor-pointer text-lg w-full md:w-auto"
                        >
                          Koppeln
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <h3 className="text-lg font-bold text-white mb-2">Manuelle Geräte-ID Setup</h3>
                      <p className="text-sm text-blue-200/70 mb-6">
                        Gib direkt die Geräte-ID (MAC-Adresse) ein, um ein bereits eingerichtetes / geflashtes Gerät in dein Dashboard aufzunehmen.
                      </p>
                      
                      <div className="flex flex-col md:flex-row gap-4 items-center">
                        <input 
                          type="text" 
                          placeholder="z.B. e3bf713c" 
                          value={manualIdInput}
                          onChange={e => setManualIdInput(e.target.value)}
                          className="bg-black/60 border border-white/20 rounded-xl px-4 py-3 text-white placeholder-white/30 outline-none w-full md:w-64 font-mono text-lg focus:border-blue-500 transition-colors"
                        />
                        <button 
                          onClick={handleManualAddSubmit}
                          className="px-8 py-3 bg-blue-500 hover:bg-blue-400 text-black font-bold rounded-xl transition-colors cursor-pointer text-lg w-full md:w-auto"
                        >
                          Hinzufügen
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="mt-6 flex justify-end">
                    <button 
                      onClick={() => setIsAddingDevice(false)}
                      className="px-6 py-3 bg-white/5 hover:bg-white/10 text-white font-bold rounded-xl transition-colors text-sm w-full md:w-auto"
                    >
                      Abbrechen
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm text-blue-200/50 mb-4">
                    Die App lauscht automatisch im Hintergrund nach neuen Geräten im "Discovery Mode". 
                    Klicke auf "Neues Gerät hinzufügen", um ein gefundenes Gerät mit einem Pairing-Code an diesen Account (UID: {user?.uid}) zu koppeln.
                  </p>
                  {discoveredDevices && discoveredDevices.length > 0 && (
                    <div className="space-y-4 mb-6">
                      <div className="text-xs font-bold text-blue-400 uppercase tracking-widest flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" /> Discovered Devices in Network:
                      </div>
                      {discoveredDevices.map(d => (
                         <div key={d.mac} className="flex flex-col bg-blue-500/5 hover:bg-blue-500/10 transition-all p-5 rounded-2xl border border-blue-500/20 gap-4">
                           <div className="flex flex-col md:flex-row items-start md:items-center justify-between w-full gap-4">
                             <div>
                               <p className="font-bold text-white flex items-center gap-2"><Wifi size={16} className="text-blue-400 animate-pulse" /> {d.model || 'GrowSafe ESP32'}</p>
                               <span className="text-[10px] bg-blue-500/20 text-blue-300 font-mono px-2 py-0.5 rounded-full uppercase">MAC: {d.mac}</span>
                             </div>
                             {pairingMac !== d.mac ? (
                               <button 
                                 onClick={() => {
                                   setPairingMac(d.mac);
                                   setInlineCodeInput('');
                                 }}
                                 className="px-4 py-2 bg-blue-500 hover:bg-blue-400 text-black text-xs font-bold rounded-xl transition-colors cursor-pointer w-full md:w-auto text-center"
                               >
                                 Jetzt koppeln
                               </button>
                             ) : (
                               <div className="flex flex-col md:flex-row gap-3 items-center w-full md:w-auto bg-black/40 p-3 rounded-xl border border-white/5">
                                 <div className="text-[10px] text-blue-300 font-bold uppercase tracking-wider md:hidden self-start">Kopplungs-Code eingeben:</div>
                                 <input 
                                   type="text" 
                                   placeholder="6-stelliger Code" 
                                   value={inlineCodeInput}
                                   onChange={e => setInlineCodeInput(e.target.value)}
                                   className="bg-black/80 border border-white/20 rounded-lg px-3 py-1.5 text-white placeholder-white/30 outline-none w-full md:w-32 font-mono text-xs text-center focus:border-blue-500 transition-colors"
                                   maxLength={6}
                                 />
                                 <div className="flex gap-2 w-full md:w-auto">
                                   <button 
                                     onClick={async () => {
                                       if (inlineCodeInput.length !== 6) {
                                         alert('Der Code muss genau 6-stellig sein.');
                                         return;
                                       }
                                       const success = await pairDevice(d.mac, inlineCodeInput);
                                       if (success) {
                                         alert(`✅ Pairing erfolgreich! Der ESP32 (${d.mac}) speichert die Daten und startet neu.`);
                                         setPairingMac(null);
                                       } else {
                                         alert('❌ Pairing fehlgeschlagen. Bitte Code kontrollieren.');
                                       }
                                     }}
                                     className="flex-1 md:flex-none px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold rounded-lg transition-colors cursor-pointer"
                                   >
                                     Koppeln
                                   </button>
                                   <button 
                                     onClick={() => setPairingMac(null)}
                                     className="flex-1 md:flex-none px-3 py-1.5 bg-white/5 hover:bg-white/10 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
                                   >
                                     Abbrechen
                                   </button>
                                 </div>
                               </div>
                             )}
                           </div>
                         </div>
                      ))}
                    </div>
                  )}

                  {/* Registered Devices List */}
                  {userDevices && userDevices.length > 0 && (
                    <div className="mt-6 pt-6 border-t border-blue-500/20">
                      <h3 className="text-lg font-bold text-white mb-4">Meine Geräte</h3>
                      <div className="space-y-3">
                        {userDevices.map(d => (
                          <div 
                            key={d.id} 
                            onClick={() => switchDevice(d.id)}
                            className={`flex border items-center justify-between p-4 rounded-2xl cursor-pointer transition-colors ${d.id === deviceId ? 'border-blue-500/50 bg-blue-500/10' : 'border-white/5 bg-black/20 hover:bg-black/40'}`}
                          >
                             <div>
                               <p className="font-bold text-white flex gap-2 items-center">
                                 {d.id === deviceId ? <Wifi size={16} className="text-green-500"/> : <WifiOff size={16} className="text-muted-color"/>}
                                 {d.device || d.model || 'GrowSafe'}
                               </p>
                               <p className="text-xs text-muted-color font-mono">ID: {d.id}</p>
                             </div>
                             <div className="flex gap-2">
                                <button
                                  className="px-3 py-1.5 bg-red-500/10 text-red-400 border border-red-500/20 rounded-lg text-xs font-bold hover:bg-red-500/20 transition-colors"
                                  onClick={async (e) => {
                                      e.stopPropagation();
                                      if(window.confirm('Gerät wirklich entfernen?')) {
                                          try {
                                              const { doc, deleteDoc } = await import('firebase/firestore');
                                              const { db } = await import('../firebase');
                                              await deleteDoc(doc(db, "users", user!.uid, "devices", d.id));
                                              alert('Gerät entfernt');
                                              if (d.id === deviceId) {
                                                window.location.reload();
                                              }
                                          } catch (e: any) {
                                              console.error(e);
                                              alert('Fehler beim Löschen');
                                          }
                                      }
                                  }}
                                >
                                  Löschen
                                </button>
                             </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </motion.div>

            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-card-bg/80 backdrop-blur-xl border border-white/5 p-6 rounded-[24px] shadow-2xl"
            >
            <div className="flex items-center gap-2 mb-6">
              <Wifi className="w-5 h-5 text-blue-400" />
              <h3 className="text-sm font-bold text-white tracking-widest uppercase">Wi-Fi Configuration</h3>
            </div>
            
            <div className="bg-blue-500/5 border border-blue-500/10 rounded-xl p-4 flex justify-between items-center mb-6">
              <div className="text-blue-200/70 text-xs font-bold uppercase tracking-widest">Pairing Code</div>
              <div className="font-mono text-xl font-bold text-blue-400 tracking-widest">------</div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">WLAN SSID</label>
                <input 
                  type="text" 
                  value={ssid}
                  onChange={e => setSsid(e.target.value)}
                  placeholder="Network Name" 
                  className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-blue-500/50 transition-colors text-sm font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">Password</label>
                <input 
                  type="password" 
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="•••••••• (leave blank to keep current)" 
                  className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-blue-500/50 transition-colors text-sm font-medium"
                />
              </div>
              <button 
                onClick={handleWifiSave}
                className="bg-blue-500 hover:bg-blue-400 text-black rounded-xl px-6 py-3 w-full transition-colors text-sm font-bold mt-2 shadow-[0_0_15px_rgba(59,130,246,0.3)]"
              >
                Save Network Settings
              </button>
              <p className="text-[10px] text-muted-color text-center mt-3 flex items-center justify-center gap-1.5"><Info className="w-3 h-3" /> Device will reboot to apply settings. UI will temporarily disconnect.</p>
            </div>
          </motion.div>
          </div>
        )}

        {/* MQTT config */}
        {activeTab === 'mqtt' && (
          <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-card-bg/80 backdrop-blur-xl border border-white/5 p-6 rounded-[24px] shadow-2xl relative overflow-hidden max-w-2xl"
          >
            <div className="absolute top-0 right-0 p-6 opacity-5 -mr-4 -mt-4"><Cloud size={100} /></div>
            <div className="flex items-center gap-2 mb-6 relative z-10">
               <Cloud className="w-5 h-5 text-purple-400" />
               <h3 className="text-sm font-bold text-white tracking-widest uppercase">MQTT Service</h3>
            </div>
            
            <div className="grid grid-cols-2 gap-y-4 gap-x-4 text-sm mb-6 pb-6 border-b border-white/5 relative z-10">
              <div>
                <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Status</div>
                <div className="font-mono text-emerald-400 flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" /> Connected</div>
              </div>

              <div>
                <div className="text-[10px] text-muted-color font-bold uppercase tracking-widest mb-1">Client ID</div>
                <div className="font-mono text-white/80 text-xs mt-1">{system?.mqttConfig?.clientId || "growsafe-device..."}</div>
              </div>
            </div>
            
            <div className="space-y-4 relative z-10">
              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-2">
                  <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">MQTT Broker Host</label>
                  <input 
                    type="text" 
                    value={mqttHost}
                    onChange={e => setMqttHost(e.target.value)}
                    placeholder="204.168.186.73 or hivemq.cloud" 
                    className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-purple-500/50 transition-colors text-sm font-medium"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">Port</label>
                  <input 
                    type="number" 
                    value={mqttPort}
                    onChange={e => setMqttPort(e.target.value)}
                    placeholder="1883" 
                    className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-purple-500/50 transition-colors text-sm font-medium"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">MQTT Username</label>
                <input 
                  type="text" 
                  value={mqttUser}
                  onChange={e => setMqttUser(e.target.value)}
                  placeholder="nodered_client" 
                  className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-purple-500/50 transition-colors text-sm font-medium"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-widest text-muted-color mb-1.5 font-bold">MQTT Password</label>
                <input 
                  type="password" 
                  value={mqttPassword}
                  onChange={e => setMqttPassword(e.target.value)}
                  placeholder="•••••••• (leave blank to keep current)" 
                  className="w-full bg-black/20 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/20 outline-none focus:border-purple-500/50 transition-colors text-sm font-medium"
                />
              </div>
              <button 
                onClick={handleMqttSave}
                className="bg-purple-500 hover:bg-purple-400 text-black rounded-xl px-6 py-3 w-full transition-colors text-sm font-bold shadow-[0_0_15px_rgba(168,85,247,0.3)] flex justify-center items-center gap-2 mt-2"
              >
                <Save className="w-4 h-4" /> Save MQTT Settings
              </button>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
