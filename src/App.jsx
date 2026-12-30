import { useState, useEffect, useRef } from "react";
import { auth, db } from "./firebase";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  updatePassword,
} from "firebase/auth";
import { ref, onValue, set, push, remove } from "firebase/database";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import "./index.css";
import logoFeeder from "./assets/logo.png";

const MAX_JADWAL_SENSOR = 5;
const MAX_WIFI_CADANGAN = 9;
const MAX_FASE_LENGTH = 50;
const MAX_WIFI_SSID_LENGTH = 32;
const MAX_WIFI_PASS_LENGTH = 63;
const ESP_ONLINE_TIMEOUT_SEC = 45;
const BAT_MIN = 11.2;
const BAT_MAX = 13.6;
const WIB_OFFSET_SEC = 25200;
const FIREBASE_INVALID_KEY_REGEX = /[.#$[\]/]/;
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DURATION_HHMMSS_REGEX = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

const hitungPersenBaterai = (volt) => {
  if (!Number.isFinite(volt)) return 0;
  const persen = ((volt - BAT_MIN) / (BAT_MAX - BAT_MIN)) * 100;
  return Math.round(Math.min(100, Math.max(0, persen)));
};

const extractSesiList = (dataFase) => {
  if (!dataFase) return [];
  const raw = Array.isArray(dataFase)
    ? dataFase
    : typeof dataFase === "object"
      ? Object.values(dataFase)
      : [];
  return raw
    .filter((item) => item && typeof item.jam === "string" && typeof item.durasi === "string")
    .map((item) => ({ jam: item.jam.trim(), durasi: item.durasi.trim() }));
};

const extractJamSensorList = (data) => {
  if (!data) return [];
  const raw = Array.isArray(data)
    ? data
    : typeof data === "object"
      ? Object.values(data)
      : [];
  return raw
    .filter((item) => item && typeof item.jam === "string" && item.jam.trim() !== "")
    .map((item) => ({ jam: item.jam.trim() }))
    .sort((a, b) => a.jam.localeCompare(b.jam))
    .slice(0, MAX_JADWAL_SENSOR);
};

const extractWifiList = (data) => {
  if (!data) return [];
  const raw = Array.isArray(data)
    ? data
    : typeof data === "object"
      ? Object.values(data)
      : [];
  return raw
    .filter((item) => item && typeof item.ssid === "string" && item.ssid.trim() !== "")
    .map((item) => ({
      ssid: item.ssid.trim(),
      password: typeof item.password === "string" ? item.password : "",
    }));
};

const FishIcon = () => (
  <img
    src={logoFeeder}
    alt="Logo"
    style={{ width: "28px", height: "28px", objectFit: "contain" }}
  />
);

const BatteryIcon = ({ persentase }) => {
  if (persentase === "--")
    return (
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect>
        <line x1="12" y1="18" x2="12.01" y2="18"></line>
      </svg>
    );
  let fillLevel = 0;
  if (persentase > 75) fillLevel = 4;
  else if (persentase > 50) fillLevel = 3;
  else if (persentase > 25) fillLevel = 2;
  else if (persentase > 5) fillLevel = 1;
  return (
    <div
      style={{ position: "relative", display: "flex", alignItems: "center" }}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect>
        <line x1="9" y1="2" x2="15" y2="2" strokeWidth="4"></line>
        {fillLevel >= 1 && (
          <rect
            x="7"
            y="17"
            width="10"
            height="3"
            fill="currentColor"
            stroke="none"
          ></rect>
        )}
        {fillLevel >= 2 && (
          <rect
            x="7"
            y="13"
            width="10"
            height="3"
            fill="currentColor"
            stroke="none"
          ></rect>
        )}
        {fillLevel >= 3 && (
          <rect
            x="7"
            y="9"
            width="10"
            height="3"
            fill="currentColor"
            stroke="none"
          ></rect>
        )}
        {fillLevel >= 4 && (
          <rect
            x="7"
            y="5"
            width="10"
            height="3"
            fill="currentColor"
            stroke="none"
          ></rect>
        )}
      </svg>
    </div>
  );
};

function App() {
  const [user, setUser] = useState(null);
  const [pesanError, setPesanError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState(() => {
    const jamSekarang = new Date().getHours();
    if (jamSekarang >= 18 || jamSekarang < 6) return "dark";
    return "light";
  });

  const [suhuAir, setSuhuAir] = useState("--");
  const [suhuUdara, setSuhuUdara] = useState("--");
  const [kelembapanBox, setKelembapanBox] = useState("--");
  const [baterai, setBaterai] = useState("--");
  const [voltaseBaterai, setVoltaseBaterai] = useState("--");

  const [wifiCadangan, setWifiCadangan] = useState([]);

  const [newPassword, setNewPassword] = useState("");
  const [allJadwal, setAllJadwal] = useState({});
  const [faseAktif, setFaseAktif] = useState("");
  const [selectedFase, setSelectedFase] = useState("");
  const [editSesi, setEditSesi] = useState([]);
  const [jadwalSensor, setJadwalSensor] = useState([]);
  const [editJadwalSensor, setEditJadwalSensor] = useState([]);
  const [isManual, setIsManual] = useState(false);

  const [modalConfig, setModalConfig] = useState({
    isOpen: false,
    type: "",
    title: "",
    desc: "",
  });
  const [modalInput, setModalInput] = useState("");
  const [modalWifiSSID, setModalWifiSSID] = useState("");
  const [modalWifiPass, setModalWifiPass] = useState("");
  const [modalWifiIndex, setModalWifiIndex] = useState(null);
  const [showModalWifiPass, setShowModalWifiPass] = useState(false);
  const [modalError, setModalError] = useState("");

  const [historyData, setHistoryData] = useState([]);
  const [logs, setLogs] = useState([]);
  const [chartFilter, setChartFilter] = useState(7);

  const [statusJadwal, setStatusJadwal] = useState("");
  const [statusJadwalSensor, setStatusJadwalSensor] = useState("");
  const [statusAuth, setStatusAuth] = useState("");

  const [currentTime, setCurrentTime] = useState(new Date());
  const [lastUpdateLocal, setLastUpdateLocal] = useState(0);
  const [isEspOnline, setIsEspOnline] = useState(false);
  const selectedFaseRef = useRef("");
  const lastOnlineValueRef = useRef(null);

  useEffect(() => {
    selectedFaseRef.current = selectedFase;
  }, [selectedFase]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);
  const toggleTheme = () =>
    setTheme((prev) => (prev === "light" ? "dark" : "light"));

  useEffect(() => {
    const timer = setInterval(() => {
      const now = new Date();
      setCurrentTime(now);
      if (lastUpdateLocal > 0) {
        const diffSeconds = Math.floor(
          (now.getTime() - lastUpdateLocal) / 1000,
        );
        setIsEspOnline(diffSeconds <= ESP_ONLINE_TIMEOUT_SEC);
      } else {
        setIsEspOnline(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lastUpdateLocal]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        // Bersihkan seluruh data sensitif dari memori browser saat logout / sesi berakhir
        setSuhuAir("--");
        setSuhuUdara("--");
        setKelembapanBox("--");
        setBaterai("--");
        setVoltaseBaterai("--");
        setWifiCadangan([]);
        setAllJadwal({});
        setFaseAktif("");
        setSelectedFase("");
        setEditSesi([]);
        setJadwalSensor([]);
        setEditJadwalSensor([]);
        setHistoryData([]);
        setLogs([]);
        setPassword("");
        setNewPassword("");
        setModalWifiSSID("");
        setModalWifiPass("");
        setIsManual(false);
        setLastUpdateLocal(0);
        setIsEspOnline(false);
        lastOnlineValueRef.current = null;
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (user) {
      const unsubSensorNow = onValue(
        ref(db, "feeder/sensor_sekarang"),
        (snapshot) => {
          if (snapshot.exists()) {
            const data = snapshot.val() || {};
            const sAir = parseFloat(data.suhu_air);
            const sUdara = parseFloat(data.suhu_udara);
            const kBox = parseFloat(data.kelembapan_box);
            const volt = parseFloat(data.voltase);

            setSuhuAir(Number.isFinite(sAir) ? sAir.toFixed(1) : "--");
            setSuhuUdara(Number.isFinite(sUdara) ? sUdara.toFixed(1) : "--");
            setKelembapanBox(Number.isFinite(kBox) ? kBox.toFixed(1) : "--");
            setVoltaseBaterai(Number.isFinite(volt) ? volt.toFixed(2) : "--");
            setBaterai(Number.isFinite(volt) ? hitungPersenBaterai(volt) : "--");
          } else {
            setSuhuAir("--");
            setSuhuUdara("--");
            setKelembapanBox("--");
            setBaterai("--");
            setVoltaseBaterai("--");
          }
        },
      );

      const unsubJadwal = onValue(ref(db, "feeder/jadwal"), (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val();
          setAllJadwal(data);
          const keys = Object.keys(data);
          const currentSelected = selectedFaseRef.current;
          const nextSelected =
            currentSelected && data[currentSelected]
              ? currentSelected
              : keys[0] || "";
          if (nextSelected !== currentSelected) {
            setSelectedFase(nextSelected);
          }
          setEditSesi(nextSelected ? extractSesiList(data[nextSelected]) : []);
        } else {
          setAllJadwal({});
          setSelectedFase("");
          setEditSesi([]);
        }
      });
      const unsubFaseAktif = onValue(ref(db, "feeder/fase_aktif"), (snapshot) =>
        setFaseAktif(snapshot.exists() ? snapshot.val() : ""),
      );
      const unsubJadwalSensor = onValue(
        ref(db, "feeder/jadwal_sensor"),
        (snapshot) => {
          if (snapshot.exists()) {
            const validList = extractJamSensorList(snapshot.val());
            setJadwalSensor(validList);
            setEditJadwalSensor(validList.map((item) => ({ jam: item.jam })));
          } else {
            setJadwalSensor([]);
            setEditJadwalSensor([]);
          }
        },
      );
      const unsubManual = onValue(
        ref(db, "feeder/perintah_manual"),
        (snapshot) => setIsManual(snapshot.exists() ? Boolean(snapshot.val()) : false),
      );
      const unsubStatus = onValue(
        ref(db, "feeder/status/last_online"),
        (snapshot) => {
          if (!snapshot.exists()) {
            lastOnlineValueRef.current = null;
            setLastUpdateLocal(0);
            setIsEspOnline(false);
            return;
          }

          const val = snapshot.val();
          const nowMs = Date.now();
          const isInitial = lastOnlineValueRef.current === null;
          const hasChanged = val !== lastOnlineValueRef.current;
          lastOnlineValueRef.current = val;

          if (!isInitial && hasChanged) {
            setLastUpdateLocal(nowMs);
            setIsEspOnline(true);
          } else if (isInitial && typeof val === "number") {
            const nowSec = Math.floor(nowMs / 1000);
            if (Math.abs(nowSec - val) <= ESP_ONLINE_TIMEOUT_SEC) {
              setLastUpdateLocal(nowMs);
              setIsEspOnline(true);
            } else {
              setLastUpdateLocal(0);
              setIsEspOnline(false);
            }
          }
        },
      );
      const unsubWifi = onValue(ref(db, "feeder/wifi"), (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val();
          setWifiCadangan(extractWifiList(data?.cadangan));
        } else {
          setWifiCadangan([]);
        }
      });

      const unsubHistory = onValue(
        ref(db, "feeder/riwayat_sensor"),
        (snapshot) => {
          if (snapshot.exists()) {
            const dataObj = snapshot.val();
            const rawData = Object.keys(dataObj)
              .map((key) => {
                const entry = dataObj[key];
                if (!entry || typeof entry.waktu_unix !== "number") return null;

                // MENGHILANGKAN EFEK GANDA ZONA WAKTU DARI ESP32 (Dikurangi 7 Jam)
                const timestampMs = (entry.waktu_unix - WIB_OFFSET_SEC) * 1000;
                const volt = parseFloat(entry.voltase);
                const sAir = parseFloat(entry.suhu_air);
                const sUdara = parseFloat(entry.suhu_udara);
                const kBox = parseFloat(entry.kelembapan_box);

                const dateObj = new Date(timestampMs);
                const tanggal = dateObj.toLocaleDateString("id-ID", {
                  day: "2-digit",
                  month: "2-digit",
                });
                const jam = dateObj.toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                });

                return {
                  timestamp: timestampMs,
                  waktu: `${tanggal} ${jam}`,
                  suhuAir: Number.isFinite(sAir) ? sAir : 0,
                  suhuUdara: Number.isFinite(sUdara) ? sUdara : 0,
                  kelembapanBox: Number.isFinite(kBox) ? kBox : 0,
                  voltase: Number.isFinite(volt) ? volt : 0,
                  persentase: hitungPersenBaterai(volt),
                };
              })
              .filter(Boolean);
            rawData.sort((a, b) => a.timestamp - b.timestamp);
            setHistoryData(rawData);
          } else {
            setHistoryData([]);
          }
        },
      );

      const unsubLog = onValue(ref(db, "feeder/log_sistem"), (snapshot) => {
        if (snapshot.exists()) {
          const logObj = snapshot.val();
          const nowUnix = Math.floor(Date.now() / 1000);
          const batasWaktu = nowUnix - 2 * 24 * 60 * 60;
          const rawLogs = Object.keys(logObj)
            .filter(
              (key) =>
                logObj[key] &&
                typeof logObj[key].timestamp === "number" &&
                logObj[key].timestamp >= batasWaktu,
            )
            .map((key) => {
              const timeDate = new Date(logObj[key].timestamp * 1000);
              return {
                id: key,
                aksi: logObj[key].aksi || "",
                timestamp: logObj[key].timestamp,
                waktu: timeDate.toLocaleString("id-ID"),
              };
            });
          rawLogs.sort((a, b) => b.timestamp - a.timestamp);
          setLogs(rawLogs);
        } else setLogs([]);
      });

      return () => {
        unsubSensorNow();
        unsubJadwal();
        unsubFaseAktif();
        unsubJadwalSensor();
        unsubManual();
        unsubStatus();
        unsubWifi();
        unsubHistory();
        unsubLog();
      };
    }
  }, [user]);

  const catatLog = (pesan) =>
    push(ref(db, "feeder/log_sistem"), {
      aksi: pesan,
      timestamp: Math.floor(Date.now() / 1000),
    });
  const handleHapusSemuaLog = () => {
    setModalConfig({
      isOpen: true,
      type: "deleteAllLogs",
      title: "Bersihkan Log Aktivitas",
      desc: "Yakin ingin menghapus SELURUH log aktivitas? Tindakan ini tidak bisa dibatalkan.",
    });
  };
  const confirmHapusSemuaLog = () => {
    remove(ref(db, "feeder/log_sistem")).then(() => {
      catatLog("Web: Seluruh log dibersihkan secara manual");
    });
    closeModal();
  };

  const handleAddSesi = () =>
    setEditSesi([...editSesi, { jam: "07:00", durasi: "00:00:05" }]);
  const handleRemoveSesi = (index) => {
    const newSesi = [...editSesi];
    newSesi.splice(index, 1);
    setEditSesi(newSesi);
  };
  const handleUbahSesi = (index, field, value) => {
    setEditSesi((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    );
  };

  const handleChangeFase = (namaFase) => {
    setSelectedFase(namaFase);
    setEditSesi(namaFase ? extractSesiList(allJadwal[namaFase]) : []);
  };

  const handleSimpanJadwal = (e) => {
    e.preventDefault();
    if (!selectedFase || FIREBASE_INVALID_KEY_REGEX.test(selectedFase)) return;

    const cleaned = editSesi
      .map((item) => ({
        jam: (item.jam || "").trim(),
        durasi: (item.durasi || "").trim(),
      }))
      .filter((item) => item.jam !== "" && item.durasi !== "");

    if (cleaned.length === 0) {
      setStatusJadwal(
        "Gagal: Minimal 1 sesi pakan. Gunakan tombol Hapus jika ingin menghapus fase.",
      );
      setTimeout(() => setStatusJadwal(""), 3000);
      return;
    }

    const hasInvalidFormat = cleaned.some(
      (item) =>
        !TIME_HHMM_REGEX.test(item.jam) ||
        !DURATION_HHMMSS_REGEX.test(item.durasi),
    );
    if (hasInvalidFormat) {
      setStatusJadwal(
        "Gagal: Format jam harus JJ:MM dan durasi harus JJ:MM:DD.",
      );
      setTimeout(() => setStatusJadwal(""), 3000);
      return;
    }

    const uniqueJams = new Set(cleaned.map((item) => item.jam));
    if (uniqueJams.size !== cleaned.length) {
      setStatusJadwal("Gagal: Terdapat jam pakan yang sama (duplikat).");
      setTimeout(() => setStatusJadwal(""), 3000);
      return;
    }

    setStatusJadwal("Menyimpan...");
    const sortedSesi = [...cleaned].sort((a, b) => a.jam.localeCompare(b.jam));
    set(ref(db, `feeder/jadwal/${selectedFase}`), sortedSesi)
      .then(() => {
        setStatusJadwal("Tersimpan!");
        catatLog(
          `Web: Jadwal ${selectedFase} diperbarui (${sortedSesi.length} sesi)`,
        );
        setTimeout(() => setStatusJadwal(""), 2500);
      })
      .catch(() => {
        setStatusJadwal("Gagal: Tidak dapat menyimpan jadwal pakan.");
        setTimeout(() => setStatusJadwal(""), 3000);
      });
  };

  const handleAddJadwalSensor = () => {
    if (editJadwalSensor.length >= MAX_JADWAL_SENSOR) {
      setStatusJadwalSensor(
        `Gagal: Maksimal ${MAX_JADWAL_SENSOR} waktu pengambilan data per hari.`,
      );
      setTimeout(() => setStatusJadwalSensor(""), 2500);
      return;
    }
    setEditJadwalSensor([...editJadwalSensor, { jam: "07:00" }]);
  };
  const handleRemoveJadwalSensor = (index) => {
    const newList = [...editJadwalSensor];
    newList.splice(index, 1);
    setEditJadwalSensor(newList);
  };
  const handleUbahJadwalSensor = (index, value) => {
    const newList = editJadwalSensor.map((item, idx) =>
      idx === index ? { ...item, jam: value } : item,
    );
    setEditJadwalSensor(newList);
  };
  const handleSimpanJadwalSensor = (e) => {
    e.preventDefault();
    const cleaned = editJadwalSensor
      .map((item) => ({ jam: (item.jam || "").trim() }))
      .filter((item) => item.jam !== "");

    if (cleaned.length > MAX_JADWAL_SENSOR) {
      setStatusJadwalSensor(
        `Gagal: Maksimal ${MAX_JADWAL_SENSOR} jadwal pengambilan data per hari.`,
      );
      setTimeout(() => setStatusJadwalSensor(""), 3000);
      return;
    }

    if (cleaned.some((item) => !TIME_HHMM_REGEX.test(item.jam))) {
      setStatusJadwalSensor("Gagal: Format jam pengambilan data harus JJ:MM.");
      setTimeout(() => setStatusJadwalSensor(""), 3000);
      return;
    }

    const uniqueJams = new Set(cleaned.map((item) => item.jam));
    if (uniqueJams.size !== cleaned.length) {
      setStatusJadwalSensor(
        "Gagal: Terdapat jam pengambilan data yang sama (duplikat).",
      );
      setTimeout(() => setStatusJadwalSensor(""), 3000);
      return;
    }

    const sortedSensor = [...cleaned].sort((a, b) =>
      a.jam.localeCompare(b.jam),
    );
    setStatusJadwalSensor("Menyimpan...");
    const savePromise =
      sortedSensor.length > 0
        ? set(ref(db, "feeder/jadwal_sensor"), sortedSensor)
        : remove(ref(db, "feeder/jadwal_sensor"));

    savePromise
      .then(() => {
        setStatusJadwalSensor("Tersimpan!");
        catatLog(
          `Web: Jadwal pengambilan data offline diperbarui (${sortedSensor.length} waktu/hari)`,
        );
        setTimeout(() => setStatusJadwalSensor(""), 2500);
      })
      .catch(() => {
        setStatusJadwalSensor("Gagal: Tidak dapat menyimpan jadwal data.");
        setTimeout(() => setStatusJadwalSensor(""), 3000);
      });
  };

  const getJamPakanAktifSet = () => {
    if (!faseAktif || !allJadwal[faseAktif]) return new Set();
    const dataFase = allJadwal[faseAktif];
    const list = Array.isArray(dataFase)
      ? dataFase
      : typeof dataFase === "object" && dataFase !== null
        ? Object.values(dataFase)
        : [];
    return new Set(
      list
        .filter((item) => item && typeof item.jam === "string")
        .map((item) => item.jam.trim()),
    );
  };

  const getJamSensorSet = () =>
    new Set(
      editJadwalSensor
        .filter((item) => item && typeof item.jam === "string" && item.jam.trim() !== "")
        .map((item) => item.jam.trim()),
    );

  const openAddWifiModal = () => {
    setModalWifiSSID("");
    setModalWifiPass("");
    setModalError("");
    setModalConfig({
      isOpen: true,
      type: "addWifi",
      title: "Tambah WiFi Cadangan",
      desc: "Sistem akan beralih ke jaringan ini jika WiFi Utama mati.",
    });
  };
  const confirmAddWifi = () => {
    const trimmedSSID = modalWifiSSID.trim();
    if (!trimmedSSID) {
      setModalError("SSID tidak boleh kosong.");
      return;
    }
    if (trimmedSSID.length > MAX_WIFI_SSID_LENGTH) {
      setModalError(`SSID maksimal ${MAX_WIFI_SSID_LENGTH} karakter.`);
      return;
    }
    if (modalWifiPass.length > MAX_WIFI_PASS_LENGTH) {
      setModalError(`Kata sandi WiFi maksimal ${MAX_WIFI_PASS_LENGTH} karakter.`);
      return;
    }
    if (wifiCadangan.length >= MAX_WIFI_CADANGAN) {
      setModalError(`Maksimal ${MAX_WIFI_CADANGAN} WiFi cadangan.`);
      return;
    }
    if (wifiCadangan.some((w) => w.ssid === trimmedSSID)) {
      setModalError("SSID ini sudah ada di daftar WiFi cadangan.");
      return;
    }
    const newCadangan = [
      ...wifiCadangan,
      { ssid: trimmedSSID, password: modalWifiPass },
    ];
    set(ref(db, "feeder/wifi/cadangan"), newCadangan);
    catatLog(`Web: WiFi Cadangan ditambahkan (${trimmedSSID})`);
    closeModal();
  };
  const openEditWifiModal = (index) => {
    if (!wifiCadangan[index]) return;
    setModalWifiSSID(wifiCadangan[index].ssid);
    setModalWifiPass(wifiCadangan[index].password || "");
    setModalWifiIndex(index);
    setModalError("");
    setModalConfig({
      isOpen: true,
      type: "editWifi",
      title: "Edit WiFi Cadangan",
      desc: "Perbarui SSID atau Sandi jaringan alternatif ini.",
    });
  };
  const confirmEditWifi = () => {
    const trimmedSSID = modalWifiSSID.trim();
    if (!trimmedSSID) {
      setModalError("SSID tidak boleh kosong.");
      return;
    }
    if (trimmedSSID.length > MAX_WIFI_SSID_LENGTH) {
      setModalError(`SSID maksimal ${MAX_WIFI_SSID_LENGTH} karakter.`);
      return;
    }
    if (modalWifiPass.length > MAX_WIFI_PASS_LENGTH) {
      setModalError(`Kata sandi WiFi maksimal ${MAX_WIFI_PASS_LENGTH} karakter.`);
      return;
    }
    if (modalWifiIndex === null || !wifiCadangan[modalWifiIndex]) {
      closeModal();
      return;
    }
    if (
      wifiCadangan.some(
        (w, idx) => idx !== modalWifiIndex && w.ssid === trimmedSSID,
      )
    ) {
      setModalError("SSID ini sudah ada di daftar WiFi cadangan.");
      return;
    }
    const newCadangan = wifiCadangan.map((item, idx) =>
      idx === modalWifiIndex
        ? { ssid: trimmedSSID, password: modalWifiPass }
        : item,
    );
    set(ref(db, "feeder/wifi/cadangan"), newCadangan);
    catatLog(`Web: WiFi Cadangan diperbarui (${trimmedSSID})`);
    closeModal();
  };
  const handleHapusWifi = (index) => {
    if (!wifiCadangan[index]) return;
    const targetSSID = wifiCadangan[index].ssid;
    const newCadangan = wifiCadangan.filter((_, idx) => idx !== index);
    if (newCadangan.length > 0) {
      set(ref(db, "feeder/wifi/cadangan"), newCadangan);
    } else {
      remove(ref(db, "feeder/wifi/cadangan"));
    }
    catatLog(`Web: WiFi Cadangan dihapus (${targetSSID})`);
  };
  const closeModal = () => {
    setModalError("");
    setModalConfig({ isOpen: false, type: "", title: "", desc: "" });
  };

  const handleAddFaseBaru = () => {
    setModalInput("");
    setModalError("");
    setModalConfig({
      isOpen: true,
      type: "addFase",
      title: "Tambah Fase Baru",
      desc: "Masukkan nama fase pakan (contoh: Fase Benih, Fase 1).",
    });
  };
  const confirmAddFase = () => {
    const namaBaru = modalInput.trim();
    if (!namaBaru) {
      setModalError("Nama fase tidak boleh kosong.");
      return;
    }
    if (namaBaru.length > MAX_FASE_LENGTH) {
      setModalError(`Nama fase maksimal ${MAX_FASE_LENGTH} karakter.`);
      return;
    }
    if (FIREBASE_INVALID_KEY_REGEX.test(namaBaru)) {
      setModalError("Nama fase tidak boleh mengandung karakter . # $ [ ] /");
      return;
    }
    if (allJadwal[namaBaru]) {
      setModalError("Nama fase sudah ada.");
      return;
    }
    const defaultSesi = [{ jam: "08:00", durasi: "00:00:05" }];
    set(ref(db, `feeder/jadwal/${namaBaru}`), defaultSesi);
    setSelectedFase(namaBaru);
    setEditSesi(defaultSesi);
    catatLog(`Web: Fase baru ditambahkan (${namaBaru})`);
    closeModal();
  };
  const handleRenameFase = () => {
    setModalInput(selectedFase);
    setModalError("");
    setModalConfig({
      isOpen: true,
      type: "renameFase",
      title: "Ganti Nama Fase",
      desc: `Masukkan nama baru untuk menggantikan "${selectedFase}".`,
    });
  };
  const confirmRenameFase = () => {
    const namaBaru = modalInput.trim();
    if (!namaBaru) {
      setModalError("Nama fase tidak boleh kosong.");
      return;
    }
    if (namaBaru.length > MAX_FASE_LENGTH) {
      setModalError(`Nama fase maksimal ${MAX_FASE_LENGTH} karakter.`);
      return;
    }
    if (FIREBASE_INVALID_KEY_REGEX.test(namaBaru)) {
      setModalError("Nama fase tidak boleh mengandung karakter . # $ [ ] /");
      return;
    }
    if (namaBaru === selectedFase) {
      closeModal();
      return;
    }
    if (allJadwal[namaBaru]) {
      setModalError("Nama fase sudah ada.");
      return;
    }
    set(ref(db, `feeder/jadwal/${namaBaru}`), allJadwal[selectedFase]);
    remove(ref(db, `feeder/jadwal/${selectedFase}`));
    if (faseAktif === selectedFase)
      set(ref(db, "feeder/fase_aktif"), namaBaru);
    setSelectedFase(namaBaru);
    catatLog(`Web: Fase ${selectedFase} diubah namanya menjadi ${namaBaru}`);
    closeModal();
  };
  const handleHapusFase = () => {
    setModalError("");
    setModalConfig({
      isOpen: true,
      type: "deleteFase",
      title: "Hapus Fase",
      desc: `Yakin ingin menghapus seluruh jadwal untuk ${selectedFase}? Tindakan ini tidak bisa dibatalkan.`,
    });
  };
  const confirmHapusFase = () => {
    const faseDihapus = selectedFase;
    remove(ref(db, `feeder/jadwal/${faseDihapus}`));
    if (faseAktif === faseDihapus) set(ref(db, "feeder/fase_aktif"), "");
    const remainingFases = Object.keys(allJadwal).filter(
      (f) => f !== faseDihapus,
    );
    const nextFase = remainingFases.length > 0 ? remainingFases[0] : "";
    setSelectedFase(nextFase);
    setEditSesi(nextFase ? extractSesiList(allJadwal[nextFase]) : []);
    catatLog(`Web: ${faseDihapus} dihapus`);
    closeModal();
  };

  const handleSetFaseAktif = () => {
    if (!selectedFase || FIREBASE_INVALID_KEY_REGEX.test(selectedFase)) return;
    set(ref(db, "feeder/fase_aktif"), selectedFase);
    catatLog(`Web: Fase Aktif diubah ke ${selectedFase}`);
  };
  const handleToggleManual = () => {
    const aksiBaru = !isManual;
    set(ref(db, "feeder/perintah_manual"), aksiBaru);
    catatLog(`Web: Pakan Manual ${aksiBaru ? "DIAKTIFKAN" : "DIMATIKAN"}`);
  };

  const getFilteredChartData = () => {
    if (!historyData || historyData.length === 0) return [];

    const waktuSekarang = new Date().getTime();

    // Mengubah value dropdown (1, 2, 3, 7, dll) menjadi hitungan milidetik
    // (rentangWaktu * 24 jam * 60 menit * 60 detik * 1000 milidetik)
    const batasWaktu =
      waktuSekarang - parseInt(chartFilter) * 24 * 60 * 60 * 1000;

    // Memfilter data yang waktunya lebih baru dari batas waktu
    return historyData.filter((data) => data.timestamp >= batasWaktu);
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setPesanError(""); // Bersihkan error lama

    if (!email.includes("@") || !email.includes(".")) {
      setPesanError(
        "Format email tidak valid. Harus mengandung '@' dan titik (.).",
      );
      return; // Hentikan proses, jangan panggil Firebase
    }

    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      // Tangkap kode error dari Firebase dan ubah jadi bahasa Indonesia
      switch (error.code) {
        case "auth/invalid-credential":
        case "auth/user-not-found":
        case "auth/wrong-password":
          setPesanError(
            "Email atau kata sandi salah. Silakan periksa kembali.",
          );
          break;
        case "auth/too-many-requests":
          setPesanError(
            "Akses ditangguhkan sementara karena terlalu banyak percobaan. Coba lagi nanti.",
          );
          break;
        case "auth/invalid-email":
          setPesanError(
            "Format email tidak valid. Gunakan format (contoh@email.com).",
          );
          break;
        case "auth/network-request-failed":
          setPesanError("Koneksi terputus. Periksa jaringan internet Anda.");
          break;
        default:
          setPesanError("Terjadi kesalahan saat masuk. Silakan coba lagi.");
          break;
      }
    }
  };
  const handleLogout = () => signOut(auth);
  const handleGantiPassword = async (e) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setStatusAuth("Gagal: Sandi minimal 8 karakter.");
      setTimeout(() => setStatusAuth(""), 3500);
      return;
    }
    setStatusAuth("Memproses...");
    try {
      await updatePassword(user, newPassword);
      setStatusAuth("Tersimpan!");
      setNewPassword("");
      catatLog("Web: Password Admin diubah");
      setTimeout(() => setStatusAuth(""), 3000);
    } catch (error) {
      if (error?.code === "auth/requires-recent-login") {
        setStatusAuth("Gagal: Sesi kadaluarsa. Silakan logout dan login kembali.");
      } else if (error?.code === "auth/weak-password") {
        setStatusAuth("Gagal: Sandi terlalu lemah.");
      } else if (error?.code === "auth/network-request-failed") {
        setStatusAuth("Gagal: Koneksi terputus.");
      } else {
        setStatusAuth("Gagal: Tidak dapat mengubah password.");
      }
      setTimeout(() => setStatusAuth(""), 4000);
    }
  };

  if (loading)
    return (
      <div style={{ textAlign: "center", marginTop: "50px" }}>Memuat...</div>
    );

  if (!user) {
    return (
      <div className="card" style={{ maxWidth: "400px", margin: "40px auto" }}>
        <div
          className="header-bar"
          style={{
            justifyContent: "center",
            position: "relative",
            marginBottom: "40px",
          }}
        >
          <h2 className="title" style={{ color: "var(--primary)" }}>
            <FishIcon /> TheDash
          </h2>
          <button
            onClick={toggleTheme}
            className="icon-btn"
            style={{
              position: "absolute",
              right: 0,
              width: "35px",
              height: "35px",
            }}
          >
            {theme === "light" ? "🌙" : "☀️"}
          </button>
        </div>
        <form onSubmit={handleLogin} noValidate>
          <div className="input-group">
            <label>Email Akses</label>
            <input
              type="email"
              className="input-field"
              placeholder="masukkan@email.com"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="input-group">
            <label>Kata Sandi</label>
            <input
              type={showPassword ? "text" : "password"}
              className="input-field"
              placeholder="••••••••"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button
              type="button"
              className="toggle-btn"
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                  <line x1="1" y1="1" x2="23" y2="23"></line>
                </svg>
              ) : (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              )}
            </button>
          </div>
          {pesanError && (
            <div
              style={{
                marginBottom: "15px",
                padding: "12px",
                borderRadius: "12px",
                backgroundColor: "rgba(179, 89, 89, 0.15)",
                border: "1px solid var(--danger)",
                color: "var(--danger)",
                fontSize: "13px",
                textAlign: "center",
                fontWeight: "500",
              }}
            >
              {pesanError}
            </div>
          )}
          <button
            type="submit"
            className="btn-primary"
            style={{ marginTop: "10px" }}
          >
            Masuk
          </button>
        </form>
      </div>
    );
  }

  const formatTime = (date) => {
    return date.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  const filteredChartData = getFilteredChartData();
  const jamPakanAktifSet = getJamPakanAktifSet();
  const jamSensorSet = getJamSensorSet();

  return (
    <>
      <div className="card">
        <div className="header-bar" style={{ flexWrap: "wrap", gap: "15px" }}>
          <h2 className="title" style={{ color: "var(--primary)" }}>
            <FishIcon /> Dashboard
          </h2>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "15px",
              background: "var(--input-bg)",
              padding: "8px 15px",
              borderRadius: "20px",
              border: "1px solid var(--border-color)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <div
                style={{
                  width: "10px",
                  height: "10px",
                  borderRadius: "50%",
                  backgroundColor: isEspOnline ? "#10b981" : "#ef4444",
                  boxShadow: `0 0 8px ${isEspOnline ? "#10b981" : "#ef4444"}`,
                }}
              ></div>
              <span
                style={{
                  fontSize: "12px",
                  fontWeight: "700",
                  color: isEspOnline ? "#10b981" : "#ef4444",
                }}
              >
                {isEspOnline ? "ALAT ONLINE" : "ALAT TIDUR"}
              </span>
            </div>
            <div
              style={{
                width: "1px",
                height: "15px",
                backgroundColor: "var(--border-color)",
              }}
            ></div>
            <span
              style={{
                fontSize: "14px",
                fontWeight: "600",
                fontFamily: "monospace",
                color: "var(--text-main)",
              }}
            >
              {formatTime(currentTime)}
            </span>
          </div>
          <div className="header-actions">
            <button onClick={toggleTheme} className="icon-btn">
              {theme === "light" ? "🌙" : "☀️"}
            </button>
            <button onClick={handleLogout} className="btn-logout">
              Keluar
            </button>
          </div>
        </div>

        <div className="sensor-grid">
          <div className="sensor-card">
            <div
              className="sensor-icon-wrapper"
              style={{
                borderColor: "var(--accent-temp)",
                color: "var(--accent-temp)",
              }}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"></path>
              </svg>
            </div>
            <div className="sensor-info">
              <div className="sensor-value">
                {suhuAir}
                {suhuAir !== "--" ? "°C" : ""}
              </div>
              <div className="sensor-label">Suhu Air</div>
            </div>
          </div>
          <div className="sensor-card">
            <div
              className="sensor-icon-wrapper"
              style={{ borderColor: "var(--primary)", color: "var(--primary)" }}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"></path>
              </svg>
            </div>
            <div className="sensor-info">
              <div className="sensor-value">
                {suhuUdara}
                {suhuUdara !== "--" ? "°C" : ""}
              </div>
              <div className="sensor-label">Suhu Box Rangkaian</div>
            </div>
          </div>
          <div className="sensor-card">
            <div
              className="sensor-icon-wrapper"
              style={{
                borderColor: "var(--accent-humid)",
                color: "var(--accent-humid)",
              }}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
              </svg>
            </div>
            <div className="sensor-info">
              <div className="sensor-value">
                {kelembapanBox}
                {kelembapanBox !== "--" ? "%" : ""}
              </div>
              <div className="sensor-label">Kelembapan Box</div>
            </div>
          </div>
          <div className="sensor-card">
            <div
              className="sensor-icon-wrapper"
              style={{
                borderColor: "var(--accent-batt)",
                color: "var(--accent-batt)",
              }}
            >
              <BatteryIcon persentase={baterai} />
            </div>
            <div className="sensor-info">
              <div className="sensor-value">
                {baterai}
                {baterai !== "--" ? "%" : ""}
              </div>
              <div
                className="sensor-label"
                style={{ display: "flex", gap: "5px", alignItems: "center" }}
              >
                Baterai{" "}
                <span
                  style={{
                    fontSize: "10px",
                    background: "var(--border-color)",
                    padding: "2px 5px",
                    borderRadius: "4px",
                  }}
                >
                  {voltaseBaterai}V
                </span>
              </div>
            </div>
          </div>
        </div>

        <div
          style={{
            background: isManual
              ? "rgba(209, 105, 105, 0.1)"
              : "var(--input-bg)",
            border: `1px solid ${isManual ? "var(--danger)" : "var(--border-color)"}`,
            borderRadius: "16px",
            padding: "25px",
            marginBottom: "35px",
            display: "flex",
            flexWrap: "wrap",
            gap: "15px",
            justifyContent: "space-between",
            alignItems: "center",
            transition: "0.3s",
          }}
        >
          <div>
            <h3
              style={{
                fontSize: "18px",
                fontWeight: "700",
                color: isManual ? "var(--danger)" : "var(--text-main)",
                marginBottom: "5px",
              }}
            >
              Kontrol Pakan Manual
            </h3>
            <p style={{ fontSize: "13px", color: "var(--text-muted)" }}>
              Menyalakan pakan secara langsung dan non-stop.
            </p>
          </div>
          <button
            onClick={handleToggleManual}
            disabled={!isEspOnline}
            style={{
              padding: "12px 25px",
              borderRadius: "12px",
              border: "none",
              fontWeight: "700",
              fontSize: "15px",
              cursor: isEspOnline ? "pointer" : "not-allowed",
              background: isEspOnline
                ? isManual
                  ? "var(--danger)"
                  : "var(--accent-batt)"
                : "var(--border-color)",
              color: isEspOnline ? "#fff" : "var(--text-muted)",
              boxShadow: isEspOnline ? "0 4px 12px rgba(0,0,0,0.1)" : "none",
              transition: "0.3s",
            }}
          >
            {isEspOnline
              ? isManual
                ? "⛔ HENTIKAN"
                : "▶ MULAI PAKAN"
              : "❌ ALAT TIDUR"}
          </button>
        </div>

        <div
          style={{
            padding: "25px",
            borderRadius: "16px",
            background: "var(--input-bg)",
            border: "1px solid var(--border-color)",
            marginBottom: "35px",
          }}
        >
          <div
            className="fase-header"
            style={{
              display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "15px",
              }}
            >
              <h3 style={{ fontSize: "15px", fontWeight: "600" }}>
                Riwayat Sensor
              </h3>
              <select
                className="input-field"
                style={{
                  width: "130px",
                  padding: "6px 10px",
                  fontSize: "13px",
                }}
                value={chartFilter}
                onChange={(e) => setChartFilter(Number(e.target.value))}
              >
                <option value={1}>1 Hari</option>
                <option value={2}>2 Hari</option>
                <option value={3}>3 Hari</option>
                <option value={7}>7 Hari</option>
                <option value={14}>14 Hari</option>
                <option value={30}>1 Bulan</option>
              </select>
            </div>

            <div
              style={{
                width: "100%",
                height: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "30px",
              }}
            >
              {filteredChartData.length > 0 ? (
                <>
                  <div style={{ height: "250px", marginBottom: "10px" }}>
                    <h4
                      style={{
                        fontSize: "12px",
                        marginBottom: "8px",
                        color: "var(--text-muted)",
                      }}
                    >
                      1. Suhu Air & Udara (°C)
                    </h4>
                    <ResponsiveContainer>
                      <LineChart
                        data={filteredChartData}
                        margin={{ top: 15, right: 10, left: -20, bottom: 15 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-color)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="waktu"
                          stroke="var(--text-muted)"
                          fontSize={11}
                          tickLine={false}
                        />
                        <YAxis
                          stroke="var(--text-muted)"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--card-bg)",
                            borderColor: "var(--border-color)",
                            borderRadius: "8px",
                            color: "var(--text-main)",
                            fontSize: "12px",
                          }}
                        />
                        <Legend
                          wrapperStyle={{
                            fontSize: "11px",
                            paddingTop: "10px",
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="suhuAir"
                          name="Suhu Air (°C)"
                          stroke="var(--accent-temp)"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                        <Line
                          type="monotone"
                          dataKey="suhuUdara"
                          name="Suhu Udara (°C)"
                          stroke="var(--primary)"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div style={{ height: "250px", marginBottom: "10px" }}>
                    <h4
                      style={{
                        fontSize: "12px",
                        marginBottom: "8px",
                        color: "var(--text-muted)",
                      }}
                    >
                      2. Kelembapan Box (%)
                    </h4>
                    <ResponsiveContainer>
                      <LineChart
                        data={filteredChartData}
                        margin={{ top: 15, right: 10, left: -20, bottom: 15 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-color)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="waktu"
                          stroke="var(--text-muted)"
                          fontSize={11}
                          tickLine={false}
                        />
                        <YAxis
                          stroke="var(--accent-humid)"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          domain={[0, 100]}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--card-bg)",
                            borderColor: "var(--border-color)",
                            borderRadius: "8px",
                            color: "var(--text-main)",
                            fontSize: "12px",
                          }}
                        />
                        <Legend
                          wrapperStyle={{
                            fontSize: "11px",
                            paddingTop: "10px",
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="kelembapanBox"
                          name="Kelembapan (%)"
                          stroke="var(--accent-humid)"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div style={{ height: "250px", marginBottom: "10px" }}>
                    <h4
                      style={{
                        fontSize: "12px",
                        marginBottom: "8px",
                        color: "var(--text-muted)",
                      }}
                    >
                      3. Tegangan Baterai (V)
                    </h4>
                    <ResponsiveContainer>
                      <LineChart
                        data={filteredChartData}
                        margin={{ top: 15, right: 10, left: -20, bottom: 15 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-color)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="waktu"
                          stroke="var(--text-muted)"
                          fontSize={11}
                          tickLine={false}
                        />
                        <YAxis
                          stroke="var(--accent-batt)"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          domain={["auto", "auto"]}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--card-bg)",
                            borderColor: "var(--border-color)",
                            borderRadius: "8px",
                            color: "var(--text-main)",
                            fontSize: "12px",
                          }}
                        />
                        <Legend
                          wrapperStyle={{
                            fontSize: "11px",
                            paddingTop: "10px",
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="voltase"
                          name="Voltase (V)"
                          stroke="var(--accent-batt)"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div style={{ height: "250px", marginBottom: "20px" }}>
                    <h4
                      style={{
                        fontSize: "12px",
                        marginBottom: "8px",
                        color: "var(--text-muted)",
                      }}
                    >
                      4. Persentase Baterai (%)
                    </h4>
                    <ResponsiveContainer>
                      <LineChart
                        data={filteredChartData}
                        margin={{ top: 15, right: 10, left: -20, bottom: 15 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-color)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="waktu"
                          stroke="var(--text-muted)"
                          fontSize={11}
                          tickLine={false}
                        />
                        <YAxis
                          stroke="#10b981"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          domain={[0, 100]}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "var(--card-bg)",
                            borderColor: "var(--border-color)",
                            borderRadius: "8px",
                            color: "var(--text-main)",
                            fontSize: "12px",
                          }}
                        />
                        <Legend
                          wrapperStyle={{
                            fontSize: "11px",
                            paddingTop: "10px",
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="persentase"
                          name="Persentase Baterai (%)"
                          stroke="#10b981"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </>
              ) : (
                <div
                  style={{
                    display: "flex",
                    height: "400px",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--text-muted)",
                    fontSize: "13px",
                  }}
                >
                  {historyData.length > 0
                    ? `Tidak ada data dalam rentang ${chartFilter} hari terakhir.`
                    : jadwalSensor.length > 0
                      ? `Belum ada data riwayat (Jadwal offline: ${jadwalSensor.map((j) => j.jam).join(", ")}).`
                      : "Belum ada data riwayat (Atur jadwal pengambilan data di bawah, maks. 5/hari)."}
                </div>
              )}
            </div>
        </div>

        <div
          style={{
            background: "var(--input-bg)",
            border: "1px solid var(--border-color)",
            borderRadius: "16px",
            padding: "25px",
            marginBottom: "35px",
          }}
        >
          <div
            className="fase-header"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid var(--border-color)",
              paddingBottom: "15px",
              marginBottom: "20px",
            }}
          >
            <div>
              <h3
                style={{
                  fontSize: "18px",
                  fontWeight: "600",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                Manajemen Jadwal
              </h3>
              <p
                style={{
                  fontSize: "13px",
                  color: "var(--text-muted)",
                  marginTop: "4px",
                }}
              >
                Fase berjalan di ESP32:{" "}
                <strong style={{ color: "var(--primary)" }}>
                  {faseAktif || "Belum ada"}
                </strong>
              </p>
            </div>
            <div style={{ display: "flex", gap: "10px" }}>
              <select
                className="input-field"
                style={{ width: "160px", padding: "8px" }}
                value={selectedFase}
                onChange={(e) => handleChangeFase(e.target.value)}
              >
                {Object.keys(allJadwal).map((fase) => (
                  <option key={fase} value={fase}>
                    {fase}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddFaseBaru}
                style={{
                  padding: "8px 15px",
                  background: "var(--border-color)",
                  border: "none",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: "600",
                  color: "var(--text-main)",
                  whiteSpace: "nowrap",
                }}
              >
                + Fase Baru
              </button>
            </div>
          </div>

          {selectedFase ? (
            <form onSubmit={handleSimpanJadwal}>
              <div
                className="fase-header"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "20px",
                }}
              >
                <div
                  style={{ display: "flex", alignItems: "center", gap: "12px" }}
                >
                  <span
                    style={{
                      fontWeight: "700",
                      color: "var(--text-main)",
                      fontSize: "16px",
                    }}
                  >
                    Edit: {selectedFase}
                  </span>
                  {faseAktif === selectedFase ? (
                    <span
                      style={{
                        background: "var(--accent-batt)",
                        color: "#fff",
                        padding: "4px 10px",
                        borderRadius: "20px",
                        fontSize: "11px",
                        fontWeight: "700",
                      }}
                    >
                      AKTIF
                    </span>
                  ) : (
                    <span
                      style={{
                        background: "var(--border-color)",
                        color: "var(--text-main)",
                        padding: "4px 10px",
                        borderRadius: "20px",
                        fontSize: "11px",
                        fontWeight: "700",
                      }}
                    >
                      TIDAK AKTIF
                    </span>
                  )}
                </div>
                <div
                  className="fase-actions"
                  style={{ display: "flex", gap: "8px" }}
                >
                  <button
                    type="button"
                    onClick={handleRenameFase}
                    style={{
                      padding: "6px 12px",
                      background: "transparent",
                      color: "var(--text-main)",
                      border: "1px solid var(--border-color)",
                      borderRadius: "6px",
                      cursor: "pointer",
                      fontSize: "12px",
                      fontWeight: "600",
                    }}
                  >
                    Ganti Nama
                  </button>
                  {faseAktif !== selectedFase && (
                    <button
                      type="button"
                      onClick={handleSetFaseAktif}
                      style={{
                        padding: "6px 12px",
                        background: "var(--primary)",
                        color: "white",
                        border: "none",
                        borderRadius: "6px",
                        cursor: "pointer",
                        fontSize: "12px",
                        fontWeight: "600",
                      }}
                    >
                      Jadikan Aktif
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleHapusFase}
                    style={{
                      padding: "6px 12px",
                      background: "var(--danger)",
                      color: "white",
                      border: "none",
                      borderRadius: "6px",
                      cursor: "pointer",
                      fontSize: "12px",
                      fontWeight: "600",
                    }}
                  >
                    Hapus
                  </button>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "15px",
                  marginBottom: "20px",
                }}
              >
                {editSesi.map((sesi, index) => (
                  <div
                    key={index}
                    className="sesi-row"
                    style={{
                      display: "flex",
                      gap: "10px",
                      alignItems: "center",
                      background: "var(--bg-color)",
                      padding: "15px",
                      borderRadius: "10px",
                      border: "1px solid var(--border-color)",
                    }}
                  >
                    <div
                      style={{
                        fontWeight: "700",
                        color: "var(--text-muted)",
                        width: "20px",
                      }}
                    >
                      {index + 1}.
                    </div>
                    <div style={{ flex: 1 }}>
                      <label
                        style={{
                          fontSize: "12px",
                          color: "var(--text-muted)",
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          flexWrap: "wrap",
                          marginBottom: "5px",
                        }}
                      >
                        <span>Jam Pakan</span>
                        {selectedFase === faseAktif &&
                          (jamSensorSet.has((sesi.jam || "").trim()) ? (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: "700",
                                color: "#fff",
                                background: "var(--accent-batt)",
                                padding: "2px 7px",
                                borderRadius: "10px",
                              }}
                            >
                              + Ambil Data
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: "600",
                                color: "var(--text-muted)",
                                background: "var(--border-color)",
                                padding: "2px 7px",
                                borderRadius: "10px",
                              }}
                            >
                              Tanpa Simpan Data
                            </span>
                          ))}
                      </label>
                      <input
                        type="time"
                        className="input-field"
                        value={sesi.jam}
                        onChange={(e) =>
                          handleUbahSesi(index, "jam", e.target.value)
                        }
                        required
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label
                        style={{
                          fontSize: "12px",
                          color: "var(--text-muted)",
                          display: "block",
                          marginBottom: "5px",
                        }}
                      >
                        Durasi (JJ:MM:DD)
                      </label>
                      <input
                        type="time"
                        step="1"
                        className="input-field"
                        value={sesi.durasi}
                        onChange={(e) =>
                          handleUbahSesi(index, "durasi", e.target.value)
                        }
                        required
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSesi(index)}
                      style={{
                        alignSelf: "flex-end",
                        height: "48px",
                        padding: "0 15px",
                        background: "var(--danger)",
                        color: "white",
                        border: "none",
                        borderRadius: "12px",
                        cursor: "pointer",
                        fontWeight: "600",
                      }}
                    >
                      X
                    </button>
                  </div>
                ))}
              </div>
              <div
                className="sesi-row"
                style={{ display: "flex", gap: "15px" }}
              >
                <button
                  type="button"
                  onClick={handleAddSesi}
                  style={{
                    flex: 1,
                    padding: "12px",
                    background: "transparent",
                    border: "2px dashed var(--border-color)",
                    color: "var(--text-main)",
                    borderRadius: "12px",
                    cursor: "pointer",
                    fontWeight: "600",
                  }}
                >
                  + Tambah Sesi Pakan
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  style={{ flex: 1 }}
                >
                  {statusJadwal === "Menyimpan..."
                    ? "Menyimpan..."
                    : "Simpan Perubahan"}
                </button>
              </div>
              {statusJadwal && (
                <p
                  style={{
                    marginTop: "10px",
                    textAlign: "center",
                    fontSize: "13px",
                    color: statusJadwal.includes("Gagal")
                      ? "var(--danger)"
                      : "var(--accent-batt)",
                  }}
                >
                  {statusJadwal}
                </p>
              )}
            </form>
          ) : (
            <div
              style={{
                textAlign: "center",
                color: "var(--text-muted)",
                padding: "20px",
              }}
            >
              Belum ada fase jadwal. Silakan buat Fase Baru.
            </div>
          )}
        </div>

        <div
          style={{
            background: "var(--input-bg)",
            border: "1px solid var(--border-color)",
            borderRadius: "16px",
            padding: "25px",
            marginBottom: "35px",
          }}
        >
          <div
            className="fase-header"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid var(--border-color)",
              paddingBottom: "15px",
              marginBottom: "20px",
              gap: "12px",
            }}
          >
            <div>
              <h3
                style={{
                  fontSize: "18px",
                  fontWeight: "600",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                Jadwal Pengambilan Data (Offline)
              </h3>
              <p
                style={{
                  fontSize: "13px",
                  color: "var(--text-muted)",
                  marginTop: "4px",
                  lineHeight: "1.5",
                }}
              >
                Maksimal {MAX_JADWAL_SENSOR} data/hari. Jika jam sama dengan
                jadwal pakan, data diambil bersamaan saat memberi pakan. Jika
                berbeda, saat memberi pakan data tidak disimpan. Saat online,
                data sensor real-time tetap selalu diperbarui ke web.
              </p>
            </div>
            <span
              style={{
                background:
                  editJadwalSensor.length >= MAX_JADWAL_SENSOR
                    ? "var(--accent-temp)"
                    : "var(--border-color)",
                color:
                  editJadwalSensor.length >= MAX_JADWAL_SENSOR
                    ? "#fff"
                    : "var(--text-main)",
                padding: "6px 12px",
                borderRadius: "20px",
                fontSize: "12px",
                fontWeight: "700",
                whiteSpace: "nowrap",
              }}
            >
              {editJadwalSensor.length}/{MAX_JADWAL_SENSOR} Waktu
            </span>
          </div>

          <form onSubmit={handleSimpanJadwalSensor}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                marginBottom: "20px",
              }}
            >
              {editJadwalSensor.length > 0 ? (
                editJadwalSensor.map((item, index) => {
                  const samaDenganPakan = jamPakanAktifSet.has(
                    (item.jam || "").trim(),
                  );
                  return (
                    <div
                      key={index}
                      className="sesi-row"
                      style={{
                        display: "flex",
                        gap: "10px",
                        alignItems: "center",
                        background: "var(--bg-color)",
                        padding: "15px",
                        borderRadius: "10px",
                        border: "1px solid var(--border-color)",
                      }}
                    >
                      <div
                        style={{
                          fontWeight: "700",
                          color: "var(--text-muted)",
                          width: "20px",
                        }}
                      >
                        {index + 1}.
                      </div>
                      <div style={{ flex: 1 }}>
                        <label
                          style={{
                            fontSize: "12px",
                            color: "var(--text-muted)",
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            flexWrap: "wrap",
                            marginBottom: "5px",
                          }}
                        >
                          <span>Jam Pengambilan Data</span>
                          {samaDenganPakan ? (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: "700",
                                color: "#fff",
                                background: "var(--accent-batt)",
                                padding: "2px 7px",
                                borderRadius: "10px",
                              }}
                            >
                              Sama dengan Jadwal Pakan
                            </span>
                          ) : (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: "600",
                                color: "var(--text-muted)",
                                background: "var(--border-color)",
                                padding: "2px 7px",
                                borderRadius: "10px",
                              }}
                            >
                              Terpisah dari Jadwal Pakan
                            </span>
                          )}
                        </label>
                        <input
                          type="time"
                          className="input-field"
                          value={item.jam}
                          onChange={(e) =>
                            handleUbahJadwalSensor(index, e.target.value)
                          }
                          required
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveJadwalSensor(index)}
                        style={{
                          alignSelf: "flex-end",
                          height: "48px",
                          padding: "0 15px",
                          background: "var(--danger)",
                          color: "white",
                          border: "none",
                          borderRadius: "12px",
                          cursor: "pointer",
                          fontWeight: "600",
                        }}
                      >
                        X
                      </button>
                    </div>
                  );
                })
              ) : (
                <div
                  style={{
                    textAlign: "center",
                    color: "var(--text-muted)",
                    fontSize: "13px",
                    padding: "18px",
                    background: "var(--bg-color)",
                    borderRadius: "10px",
                    border: "1px dashed var(--border-color)",
                  }}
                >
                  Belum ada jadwal pengambilan data offline. Data tidak akan
                  disimpan ke memori alat sampai Anda menambahkan jadwal.
                </div>
              )}
            </div>

            <div className="sesi-row" style={{ display: "flex", gap: "15px" }}>
              <button
                type="button"
                onClick={handleAddJadwalSensor}
                disabled={editJadwalSensor.length >= MAX_JADWAL_SENSOR}
                style={{
                  flex: 1,
                  padding: "12px",
                  background: "transparent",
                  border: "2px dashed var(--border-color)",
                  color:
                    editJadwalSensor.length >= MAX_JADWAL_SENSOR
                      ? "var(--text-muted)"
                      : "var(--text-main)",
                  borderRadius: "12px",
                  cursor:
                    editJadwalSensor.length >= MAX_JADWAL_SENSOR
                      ? "not-allowed"
                      : "pointer",
                  fontWeight: "600",
                  opacity:
                    editJadwalSensor.length >= MAX_JADWAL_SENSOR ? 0.6 : 1,
                }}
              >
                {editJadwalSensor.length >= MAX_JADWAL_SENSOR
                  ? `Batas Maksimal Tercapai (${MAX_JADWAL_SENSOR}/${MAX_JADWAL_SENSOR})`
                  : "+ Tambah Waktu Data"}
              </button>
              <button
                type="submit"
                className="btn-primary"
                style={{ flex: 1 }}
              >
                {statusJadwalSensor === "Menyimpan..."
                  ? "Menyimpan..."
                  : "Simpan Jadwal Data"}
              </button>
            </div>
            {statusJadwalSensor && (
              <p
                style={{
                  marginTop: "10px",
                  textAlign: "center",
                  fontSize: "13px",
                  color: statusJadwalSensor.includes("Gagal")
                    ? "var(--danger)"
                    : "var(--accent-batt)",
                }}
              >
                {statusJadwalSensor}
              </p>
            )}
          </form>
        </div>

        <div
          className="bottom-panels"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
            gap: "25px",
          }}
        >
          <div
            style={{
              padding: "20px",
              borderRadius: "16px",
              background: "var(--input-bg)",
              border: "1px solid var(--border-color)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "12px",
              }}
            >
              <div
                style={{
                  fontSize: "13px",
                  fontWeight: "700",
                  color: "var(--text-muted)",
                }}
              >
                JARINGAN CADANGAN ({wifiCadangan.length}/{MAX_WIFI_CADANGAN})
              </div>
              {wifiCadangan.length < MAX_WIFI_CADANGAN && (
                <button
                  type="button"
                  onClick={openAddWifiModal}
                  style={{
                    padding: "5px 10px",
                    background: "var(--border-color)",
                    border: "none",
                    borderRadius: "6px",
                    fontSize: "11px",
                    fontWeight: "700",
                    cursor: "pointer",
                    color: "var(--text-main)",
                  }}
                >
                  + Tambah
                </button>
              )}
            </div>

            <div
              style={{ display: "flex", flexDirection: "column", gap: "8px" }}
            >
              {wifiCadangan.map((wifi, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    background: "var(--bg-color)",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: "1px solid var(--border-color)",
                  }}
                >
                  <div style={{ fontSize: "13px", fontWeight: "600" }}>
                    {wifi.ssid}
                  </div>
                  <div style={{ display: "flex", gap: "5px" }}>
                    <button
                      type="button"
                      onClick={() => openEditWifiModal(idx)}
                      style={{
                        padding: "4px 8px",
                        background: "transparent",
                        border: "1px solid var(--border-color)",
                        borderRadius: "4px",
                        cursor: "pointer",
                        fontSize: "11px",
                        color: "var(--text-main)",
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleHapusWifi(idx)}
                      style={{
                        padding: "4px 8px",
                        background: "var(--danger)",
                        color: "white",
                        border: "none",
                        borderRadius: "4px",
                        cursor: "pointer",
                        fontSize: "11px",
                      }}
                    >
                      X
                    </button>
                  </div>
                </div>
              ))}
              {wifiCadangan.length === 0 && (
                <div
                  style={{
                    fontSize: "12px",
                    color: "var(--text-muted)",
                    textAlign: "center",
                    padding: "10px 0",
                  }}
                >
                  Belum ada WiFi cadangan.
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={handleGantiPassword}
            style={{
              padding: "20px",
              borderRadius: "16px",
              background: "var(--input-bg)",
              border: "1px solid var(--border-color)",
              height: "fit-content",
            }}
          >
            <h3
              style={{
                marginBottom: "15px",
                fontSize: "16px",
                fontWeight: "600",
              }}
            >
              Keamanan Admin
            </h3>
            <div className="input-group">
              <label>Kata Sandi Baru</label>
              <input
                type="password"
                className="input-field"
                placeholder="Minimal 8 karakter"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength="8"
              />
            </div>
            <button
              type="submit"
              className="btn-primary"
              style={{ background: "var(--danger)" }}
            >
              {statusAuth === "Memproses..." ? "Memproses..." : "Ubah Password"}
            </button>
            {statusAuth && (
              <p
                style={{
                  marginTop: "10px",
                  fontSize: "13px",
                  color: statusAuth.includes("Gagal")
                    ? "var(--danger)"
                    : "var(--accent-batt)",
                }}
              >
                {statusAuth}
              </p>
            )}
          </form>
        </div>

        <div
          style={{
            padding: "25px",
            borderRadius: "16px",
            background: "var(--input-bg)",
            border: "1px solid var(--border-color)",
            marginTop: "35px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "15px",
              gap: "12px",
            }}
          >
            <h3 style={{ fontSize: "18px", fontWeight: "600" }}>
              Log Aktivitas
            </h3>
            <button
              onClick={handleHapusSemuaLog}
              style={{
                padding: "6px 12px",
                background: "var(--danger)",
                color: "white",
                border: "none",
                borderRadius: "8px",
                fontSize: "11px",
                fontWeight: "700",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              Bersihkan Log
            </button>
          </div>
          <div
            className="log-list"
            style={{
              maxHeight: "400px",
              overflowY: "auto",
              paddingRight: "10px",
            }}
          >
            {logs.length > 0 ? (
              logs.map((log) => (
                <div
                  key={log.id}
                  style={{
                    padding: "12px 0",
                    borderBottom: "1px solid var(--border-color)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "11px",
                      color: "var(--text-muted)",
                      fontWeight: "500",
                    }}
                  >
                    {log.waktu}
                  </span>
                  <span
                    style={{ fontSize: "14px", color: "var(--text-main)" }}
                  >
                    {log.aksi}
                  </span>
                </div>
              ))
            ) : (
              <div
                style={{
                  textAlign: "center",
                  color: "var(--text-muted)",
                  fontSize: "13px",
                  padding: "20px 0",
                }}
              >
                Log kosong.
              </div>
            )}
          </div>
        </div>
      </div>

      {modalConfig.isOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h3 className="modal-title">{modalConfig.title}</h3>
            <p className="modal-desc">{modalConfig.desc}</p>

            {(modalConfig.type === "addFase" ||
              modalConfig.type === "renameFase") && (
              <div className="input-group" style={{ marginBottom: 0 }}>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ketik nama fase..."
                  maxLength={MAX_FASE_LENGTH}
                  value={modalInput}
                  onChange={(e) => setModalInput(e.target.value)}
                  autoFocus
                />
              </div>
            )}

            {(modalConfig.type === "addWifi" ||
              modalConfig.type === "editWifi") && (
              <>
                <div className="input-group" style={{ marginBottom: "15px" }}>
                  <label>SSID Jaringan</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Contoh: Hotspot HP"
                    maxLength={MAX_WIFI_SSID_LENGTH}
                    autoComplete="off"
                    value={modalWifiSSID}
                    onChange={(e) => setModalWifiSSID(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Kata Sandi</label>
                  <input
                    type={showModalWifiPass ? "text" : "password"}
                    className="input-field"
                    placeholder="Kosongkan jika open"
                    maxLength={MAX_WIFI_PASS_LENGTH}
                    autoComplete="off"
                    value={modalWifiPass}
                    onChange={(e) => setModalWifiPass(e.target.value)}
                  />
                  <button
                    type="button"
                    className="toggle-btn"
                    onClick={() => setShowModalWifiPass(!showModalWifiPass)}
                  >
                    {showModalWifiPass ? (
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
                        <line x1="1" y1="1" x2="23" y2="23"></line>
                      </svg>
                    ) : (
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                        <circle cx="12" cy="12" r="3"></circle>
                      </svg>
                    )}
                  </button>
                </div>
              </>
            )}

            {modalError && (
              <p
                style={{
                  marginTop: "12px",
                  fontSize: "12px",
                  color: "var(--danger)",
                  fontWeight: "600",
                }}
              >
                {modalError}
              </p>
            )}

            <div className="modal-actions">
              <button className="btn-cancel" onClick={closeModal}>
                Batal
              </button>

              {modalConfig.type === "addFase" && (
                <button
                  className="btn-primary"
                  style={{ width: "auto", padding: "10px 18px" }}
                  onClick={confirmAddFase}
                >
                  Simpan
                </button>
              )}
              {modalConfig.type === "renameFase" && (
                <button
                  className="btn-primary"
                  style={{ width: "auto", padding: "10px 18px" }}
                  onClick={confirmRenameFase}
                >
                  Simpan
                </button>
              )}
              {modalConfig.type === "deleteFase" && (
                <button
                  className="btn-primary"
                  style={{
                    width: "auto",
                    padding: "10px 18px",
                    background: "var(--danger)",
                  }}
                  onClick={confirmHapusFase}
                >
                  Ya, Hapus
                </button>
              )}

              {modalConfig.type === "addWifi" && (
                <button
                  className="btn-primary"
                  style={{ width: "auto", padding: "10px 18px" }}
                  onClick={confirmAddWifi}
                >
                  Tambahkan
                </button>
              )}
              {modalConfig.type === "editWifi" && (
                <button
                  className="btn-primary"
                  style={{ width: "auto", padding: "10px 18px" }}
                  onClick={confirmEditWifi}
                >
                  Simpan
                </button>
              )}

              {modalConfig.type === "deleteAllLogs" && (
                <button
                  className="btn-primary"
                  style={{
                    width: "auto",
                    padding: "10px 18px",
                    background: "var(--danger)",
                  }}
                  onClick={confirmHapusSemuaLog}
                >
                  Ya, Hapus Semua
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default App;
