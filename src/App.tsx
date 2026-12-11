/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Youtube, 
  Database, 
  RefreshCw, 
  FileDown, 
  Trash2, 
  Sparkles, 
  Info,
  CheckCircle2,
  AlertCircle,
  FolderOpen
} from 'lucide-react';

import { VideoItem, FilterState, AppSettings } from './types';
import { 
  getAllVideosFromDb, 
  saveVideosToDb, 
  updateVideoMetadata, 
  deleteVideoFromDb, 
  clearAllDb 
} from './db/indexedDb';
import { exportVideosToCSV } from './utils/csvExport';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ChannelInputBar } from './components/ChannelInputBar';
import { FilterBar } from './components/FilterBar';
import { VideoListTable } from './components/VideoListTable';
import { StatsOverview } from './components/StatsOverview';
import { SpeakerEditModal } from './components/SpeakerEditModal';

const SETTINGS_KEY = 'yt_pwa_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  autoUpdateOnLaunch: true,
  activeChannelUrl: 'https://www.youtube.com/@suspilne.news',
  youtubeApiKey: '',
};

export default function App() {
  const isOnline = useOnlineStatus();

  // State
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncingOnLaunch, setIsSyncingOnLaunch] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [selectedVideoForEdit, setSelectedVideoForEdit] = useState<VideoItem | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  // App Settings
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
    } catch {
      // fallback
    }
    return DEFAULT_SETTINGS;
  });

  // Filters State
  const [filters, setFilters] = useState<FilterState>({
    searchQuery: '',
    speakerQuery: '',
    startDate: '',
    endDate: '',
    sortBy: 'date-desc',
    channelFilter: 'all',
    hasSpeakerFilter: 'all',
  });

  // Save settings helper
  const updateSettings = useCallback((newSettings: Partial<AppSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...newSettings };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
      } catch (e) {
        console.error('Failed to save settings:', e);
      }
      return updated;
    });
  }, []);

  // Fetch channel from server or API
  const fetchChannelData = useCallback(async (channelUrl: string, apiKey?: string, isLaunchAutoSync = false) => {
    if (!channelUrl) return;

    if (isLaunchAutoSync) {
      setIsSyncingOnLaunch(true);
    } else {
      setIsLoading(true);
    }

    setStatusMessage({
      type: 'info',
      text: isLaunchAutoSync
        ? 'Оновлення бази даних каналу при запуску...'
        : 'Синхронізація відео з YouTube каналу...',
    });

    try {
      const response = await fetch('/api/youtube/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: channelUrl, apiKey }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Помилка завантаження даних каналу');
      }

      const fetchedVideos: VideoItem[] = data.videos || [];

      // Save to IndexedDB (merges with existing custom speakers/notes)
      const merged = await saveVideosToDb(fetchedVideos, {
        channelId: data.channelId || 'UC_synced',
        channelTitle: data.channelTitle || 'YouTube Channel',
        channelUrl: data.channelUrl || channelUrl,
        videoCount: fetchedVideos.length,
        lastSyncedAt: new Date().toISOString(),
      });

      // Reload all videos from DB
      const allDbVideos = await getAllVideosFromDb();
      setVideos(allDbVideos);

      // Save active channel in settings
      updateSettings({
        activeChannelUrl: channelUrl,
        lastSyncTime: new Date().toISOString(),
      });

      setStatusMessage({
        type: 'success',
        text: `Успішно оновлено! Отримано ${fetchedVideos.length} відео з каналу «${data.channelTitle}»`,
      });

      setTimeout(() => setStatusMessage(null), 5000);
    } catch (err: any) {
      console.warn('Channel fetch error:', err.message);
      setStatusMessage({
        type: 'error',
        text: `Помилка оновлення: ${err.message}. Використовуються збережені локальні записи.`,
      });
      setTimeout(() => setStatusMessage(null), 7000);
    } finally {
      setIsLoading(false);
      setIsSyncingOnLaunch(false);
    }
  }, [updateSettings]);

  // Initial Launch: Load from IndexedDB and Auto-Update
  useEffect(() => {
    async function initApp() {
      try {
        const stored = await getAllVideosFromDb();
        
        if (stored.length > 0) {
          setVideos(stored);

          // If autoUpdateOnLaunch is true, and we are online, trigger background update
          if (settings.autoUpdateOnLaunch && navigator.onLine && settings.activeChannelUrl) {
            fetchChannelData(settings.activeChannelUrl, settings.youtubeApiKey, true);
          }
        } else {
          // If database is completely empty on first run, load initial preset channel
          if (settings.activeChannelUrl) {
            fetchChannelData(settings.activeChannelUrl, settings.youtubeApiKey, false);
          }
        }
      } catch (err) {
        console.error('Failed to initialize local database:', err);
      }
    }

    initApp();
  }, []); // Run once on startup

  // Save Speaker & Notes from Modal
  const handleSaveSpeakerDetails = async (
    videoId: string,
    speaker: string,
    customNotes: string,
    category: string
  ) => {
    const updated = await updateVideoMetadata(videoId, { speaker, customNotes, category });
    setVideos((prev) => prev.map((v) => (v.id === videoId ? updated : v)));
    setStatusMessage({
      type: 'success',
      text: `Збережено дані для відео: Доповідач «${speaker || 'Очищено'}»`,
    });
    setTimeout(() => setStatusMessage(null), 3000);
  };

  // Inline Speaker quick update
  const handleInlineUpdateSpeaker = async (videoId: string, speaker: string) => {
    const updated = await updateVideoMetadata(videoId, { speaker });
    setVideos((prev) => prev.map((v) => (v.id === videoId ? updated : v)));
  };

  // Delete Video
  const handleDeleteVideo = async (videoId: string) => {
    await deleteVideoFromDb(videoId);
    setVideos((prev) => prev.filter((v) => v.id !== videoId));
    setStatusMessage({ type: 'success', text: 'Відео успішно видалено з бази даних.' });
    setTimeout(() => setStatusMessage(null), 3000);
  };

  // Clear All Local DB
  const handleClearAll = async () => {
    if (!confirm('Ви впевнені, що хочете повністю очистити локальну базу даних відео?')) return;
    await clearAllDb();
    setVideos([]);
    setStatusMessage({ type: 'info', text: 'Локальну базу даних повністю очищено.' });
    setTimeout(() => setStatusMessage(null), 3000);
  };

  // Available unique speakers for quick auto-complete
  const availableSpeakers = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      if (v.speaker && v.speaker.trim()) {
        set.add(v.speaker.trim());
      }
    }
    return Array.from(set).sort();
  }, [videos]);

  // Filtered & Sorted Videos
  const filteredVideos = useMemo(() => {
    return videos.filter((v) => {
      // Keyword search (title, notes, channel, speaker)
      if (filters.searchQuery.trim()) {
        const query = filters.searchQuery.toLowerCase();
        const matchesTitle = v.title.toLowerCase().includes(query);
        const matchesSpeaker = v.speaker?.toLowerCase().includes(query);
        const matchesNotes = v.customNotes?.toLowerCase().includes(query);
        const matchesChannel = v.channelTitle?.toLowerCase().includes(query);
        const matchesCategory = v.category?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesSpeaker && !matchesNotes && !matchesChannel && !matchesCategory) {
          return false;
        }
      }

      // Speaker query filter
      if (filters.speakerQuery.trim()) {
        const spkQ = filters.speakerQuery.toLowerCase();
        if (!v.speaker || !v.speaker.toLowerCase().includes(spkQ)) {
          return false;
        }
      }

      // Date range filter
      if (filters.startDate) {
        const start = new Date(filters.startDate).getTime();
        const vDate = new Date(v.publishedAt).getTime();
        if (vDate < start) return false;
      }

      if (filters.endDate) {
        const end = new Date(filters.endDate);
        end.setHours(23, 59, 59, 999);
        const vDate = new Date(v.publishedAt).getTime();
        if (vDate > end.getTime()) return false;
      }

      // Speaker presence filter
      if (filters.hasSpeakerFilter === 'with-speaker') {
        if (!v.speaker || !v.speaker.trim()) return false;
      } else if (filters.hasSpeakerFilter === 'without-speaker') {
        if (v.speaker && v.speaker.trim()) return false;
      }

      return true;
    }).sort((a, b) => {
      switch (filters.sortBy) {
        case 'date-desc':
          return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
        case 'date-asc':
          return new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime();
        case 'views-desc':
          return (b.views || 0) - (a.views || 0);
        case 'views-asc':
          return (a.views || 0) - (b.views || 0);
        case 'likes-desc':
          return (b.likes || 0) - (a.likes || 0);
        case 'comments-desc':
          return (b.comments || 0) - (a.comments || 0);
        case 'speaker-asc':
          return (a.speaker || '').localeCompare(b.speaker || '', 'uk');
        case 'title-asc':
          return a.title.localeCompare(b.title, 'uk');
        default:
          return 0;
      }
    });
  }, [videos, filters]);

  // Export CSV handler
  const handleExportCSV = () => {
    const filename = `youtube_videos_${new Date().toISOString().split('T')[0]}.csv`;
    exportVideosToCSV(filteredVideos, filename);
  };

  // Channel Title from active catalog
  const activeChannelTitle = videos[0]?.channelTitle || 'Не вибрано';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-red-600/30">
      {/* Top Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Logo & Title */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-tr from-red-600 to-rose-500 shadow-md shadow-red-600/30 text-white">
              <Youtube className="w-5 h-5 fill-current" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm md:text-base font-bold text-white tracking-tight">
                  YouTube Офлайн Каталог
                </h1>
                <span className="rounded-full bg-red-600/20 text-red-400 border border-red-500/30 px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
                  PWA
                </span>
              </div>
              <p className="hidden sm:block text-[11px] text-slate-400">
                Каталогізація, облік доповідачів, офлайн-пошук та експорт у CSV
              </p>
            </div>
          </div>

          {/* Right Header: Online Status, Clear DB, Install PWA */}
          <div className="flex items-center gap-2.5">
            <OfflineIndicator cachedCount={videos.length} />
            <PWAInstallButton />
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Status Notification Banner */}
        {statusMessage && (
          <div
            className={`flex items-center justify-between rounded-xl p-3.5 text-xs md:text-sm font-medium border shadow-lg animate-in slide-in-from-top-2 duration-200 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-200'
                : statusMessage.type === 'error'
                ? 'bg-rose-950/80 border-rose-500/40 text-rose-200'
                : 'bg-blue-950/80 border-blue-500/40 text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {statusMessage.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
              {statusMessage.type === 'error' && <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />}
              {statusMessage.type === 'info' && <RefreshCw className="w-4 h-4 text-blue-400 animate-spin shrink-0" />}
              <span>{statusMessage.text}</span>
            </div>
            <button
              onClick={() => setStatusMessage(null)}
              className="ml-4 text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>
        )}

        {/* Channel Input & Sync Bar */}
        <ChannelInputBar
          onFetchChannel={fetchChannelData}
          isLoading={isLoading || isSyncingOnLaunch}
          currentChannelTitle={activeChannelTitle}
          youtubeApiKey={settings.youtubeApiKey}
          onSaveApiKey={(key) => updateSettings({ youtubeApiKey: key })}
          autoUpdate={settings.autoUpdateOnLaunch}
          onToggleAutoUpdate={(val) => updateSettings({ autoUpdateOnLaunch: val })}
        />

        {/* Stats Metrics Overview */}
        <StatsOverview videos={videos} />

        {/* Filter and Search Bar */}
        <FilterBar
          filters={filters}
          onFilterChange={setFilters}
          onResetFilters={() =>
            setFilters({
              searchQuery: '',
              speakerQuery: '',
              startDate: '',
              endDate: '',
              sortBy: 'date-desc',
              channelFilter: 'all',
              hasSpeakerFilter: 'all',
            })
          }
          onExportCSV={handleExportCSV}
          totalCount={videos.length}
          filteredCount={filteredVideos.length}
          availableSpeakers={availableSpeakers}
        />

        {/* Videos Display */}
        {videos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-800 text-slate-400">
              <FolderOpen className="w-7 h-7" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-white">
              Локальна база даних порожня
            </h3>
            <p className="mt-1.5 text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
              Введіть посилання на YouTube канал вище або скористайтеся кнопками швидкого вибору каналів, щоб завантажити перелік відео у внутрішню базу.
            </p>
          </div>
        ) : filteredVideos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
            <h3 className="text-sm font-semibold text-white">Нічого не знайдено</h3>
            <p className="mt-1 text-xs text-slate-400">
              Жодне відео не відповідає вказаним критеріям пошуку або фільтрам за датою.
            </p>
          </div>
        ) : (
          <VideoListTable
            videos={filteredVideos}
            onEditVideo={(video) => {
              setSelectedVideoForEdit(video);
              setIsEditModalOpen(true);
            }}
            onInlineUpdateSpeaker={handleInlineUpdateSpeaker}
            onDeleteVideo={handleDeleteVideo}
          />
        )}

        {/* Footer Actions & Storage Notice */}
        {videos.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800/80 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <Database className="w-3.5 h-3.5 text-slate-400" />
              <span>Збережено локально в браузері (IndexedDB). Доступно 100% без інтернету.</span>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={handleClearAll}
                className="inline-flex items-center gap-1.5 text-rose-400 hover:text-rose-300 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Очистити локальну базу
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Speaker & Custom Note Edit Modal */}
      <SpeakerEditModal
        video={selectedVideoForEdit}
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedVideoForEdit(null);
        }}
        onSave={handleSaveSpeakerDetails}
      />
    </div>
  );
}
