const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('launcher', {
  getProfiles: () => ipcRenderer.invoke('profile:list'),
  createProfile: (name) => ipcRenderer.invoke('profile:create', name),
  renameProfile: (id, name) => ipcRenderer.invoke('profile:rename', id, name),
  deleteProfile: (id) => ipcRenderer.invoke('profile:delete', id),
  activateProfile: (id) => ipcRenderer.invoke('profile:activate', id),
  getLibrary: (profileId) => ipcRenderer.invoke('library:get', profileId),
  saveLibrary: (profileId, games) => ipcRenderer.invoke('library:save', profileId, games),
  getWishlist: (profileId) => ipcRenderer.invoke('wishlist:get', profileId),
  saveWishlist: (profileId, items) => ipcRenderer.invoke('wishlist:save', profileId, items),
  fetchWishlistPrices: (items, options) => ipcRenderer.invoke('wishlist:fetch-prices', items, options),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  pickExecutable: () => ipcRenderer.invoke('dialog:pick-executable'),
  pickImage: () => ipcRenderer.invoke('dialog:pick-image'),
  readImageAsDataUrl: (filePath) => ipcRenderer.invoke('image:to-data-url', filePath),
  fetchCoverArt: (title, appId) => ipcRenderer.invoke('cover:fetch', title, appId),
  fetchGameInfo: (title, appId) => ipcRenderer.invoke('game:info', title, appId),
  getRecompCatalog: (options) => ipcRenderer.invoke('recomp:catalog', options),
  fetchRecompCover: (coverPath) => ipcRenderer.invoke('recomp:cover', coverPath),
  fetchControllerSupport: (appId) => ipcRenderer.invoke('game:controller-support', appId),
  getGameVersion: (executablePath) => ipcRenderer.invoke('game:version', executablePath),
  searchSteamGames: (term) => ipcRenderer.invoke('steam:search', term),
  lookupSteamGame: (title) => ipcRenderer.invoke('steam:lookup', title),
  syncAchievements: (profileId, gameId, options) =>
    ipcRenderer.invoke('achievements:sync', profileId, gameId, options),
  getAchievementStatus: () => ipcRenderer.invoke('achievements:status'),
  getRetroAchievementsSettings: () => ipcRenderer.invoke('ra:get-settings'),
  saveRetroAchievementsSettings: (input) => ipcRenderer.invoke('ra:save-settings', input),
  testRetroAchievements: (input) => ipcRenderer.invoke('ra:test', input),
  getRecompAchievementsSettings: () => ipcRenderer.invoke('recompach:get-settings'),
  startRecompAchievementsLink: () => ipcRenderer.invoke('recompach:link-start'),
  pollRecompAchievementsLink: () => ipcRenderer.invoke('recompach:link-poll'),
  cancelRecompAchievementsLink: () => ipcRenderer.invoke('recompach:link-cancel'),
  signOutRecompAchievements: () => ipcRenderer.invoke('recompach:signout'),
  onAchievementUnlocked: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('achievement:unlocked', listener)
    return () => ipcRenderer.removeListener('achievement:unlocked', listener)
  },
  launchGame: (profileId, gameId, executablePath, options) =>
    ipcRenderer.invoke('game:launch', profileId, gameId, executablePath, options),
  launchWebApp: (appId, profileId, gameId) =>
    ipcRenderer.invoke('game:launch-webapp', appId, profileId, gameId),
  stopGame: (profileId, gameId) => ipcRenderer.invoke('game:stop', profileId, gameId),
  getRunningGames: () => ipcRenderer.invoke('game:running'),
  getLaunchFailures: () => ipcRenderer.invoke('game:launch-failures'),
  onGameRunningChanged: (callback) => {
    const listener = (_event, games) => callback(games)
    ipcRenderer.on('game:running-changed', listener)
    return () => ipcRenderer.removeListener('game:running-changed', listener)
  },
  getGameBackupStatuses: () => ipcRenderer.invoke('game:backup-status'),
  onGameBackupStatusChanged: (callback) => {
    const listener = (_event, statuses) => callback(statuses)
    ipcRenderer.on('game:backup-status-changed', listener)
    return () => ipcRenderer.removeListener('game:backup-status-changed', listener)
  },
  onLibraryChanged: (callback) => {
    const listener = (_event, profileId) => callback(profileId)
    ipcRenderer.on('library:changed', listener)
    return () => ipcRenderer.removeListener('library:changed', listener)
  },
  revealGame: (targetPath) => ipcRenderer.invoke('game:reveal', targetPath),
  openGameFolder: (targetPath) => ipcRenderer.invoke('game:open-folder', targetPath),
  createGameShortcut: (title, executablePath) =>
    ipcRenderer.invoke('game:create-shortcut', title, executablePath),
  getVersion: () => ipcRenderer.invoke('app:version'),
  getUpdateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status)
    ipcRenderer.on('update:status-changed', listener)
    return () => ipcRenderer.removeListener('update:status-changed', listener)
  },
  getUserDataPath: () => ipcRenderer.invoke('app:user-data-path'),
  getStorageInfo: () => ipcRenderer.invoke('app:storage-info'),
  openUserDataFolder: () => ipcRenderer.invoke('app:open-user-data'),
  clearAchievementCache: () => ipcRenderer.invoke('app:clear-achievement-cache'),
  getSaveBackupSettings: () => ipcRenderer.invoke('savebackup:settings:get'),
  saveSaveBackupSettings: (settings) => ipcRenderer.invoke('savebackup:settings:save', settings),
  pickSaveBackupFolder: () => ipcRenderer.invoke('savebackup:pick-folder'),
  scanSaveBackup: (profileId) => ipcRenderer.invoke('savebackup:scan', profileId),
  runSaveBackup: (settings) => ipcRenderer.invoke('savebackup:run', settings),
  openSaveBackupFolder: () => ipcRenderer.invoke('savebackup:open-folder'),
  getLoginSettings: () => ipcRenderer.invoke('app:get-login-settings'),
  setLoginSettings: (openAtLogin) => ipcRenderer.invoke('app:set-login-settings', openAtLogin),
  getPreferences: () => ipcRenderer.invoke('app:get-preferences'),
  setStartMinimized: (startMinimized) => ipcRenderer.invoke('app:set-start-minimized', startMinimized),
  setLaunchIntoMetroX: (launchIntoMetroX) =>
    ipcRenderer.invoke('app:set-launch-into-metrox', launchIntoMetroX),
  getNativeControllerState: () => ipcRenderer.invoke('controller:get-native-state'),
  setControllerBridgeActive: (active) => ipcRenderer.invoke('controller:set-bridge-active', active),
  onNativeControllerState: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('controller:native-state', listener)
    return () => ipcRenderer.removeListener('controller:native-state', listener)
  },
  simulateNativePad: (input) => ipcRenderer.invoke('controller:test-pad', input),
  testInputHotkey: (name) => ipcRenderer.invoke('controller:test-hotkey', name),
  logGamepad: (message) => ipcRenderer.invoke('gamepad:log', message),
  requestPlayStationHid: () => ipcRenderer.invoke('hid:request-playstation'),
  getInputConfig: () => ipcRenderer.invoke('input:get-config'),
  saveInputConfig: (config) => ipcRenderer.invoke('input:save-config', config),
  getInputStatus: () => ipcRenderer.invoke('input:get-status'),
  installInputDrivers: () => ipcRenderer.invoke('input:install-drivers'),
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    setFullScreen: (fullscreen) => ipcRenderer.invoke('window:set-fullscreen', fullscreen),
    isFullScreen: () => ipcRenderer.invoke('window:is-fullscreen'),
    showFullscreenCover: (accent) => ipcRenderer.invoke('window:show-fullscreen-cover', accent),
    hideFullscreenCover: () => ipcRenderer.invoke('window:hide-fullscreen-cover'),
    holdLaunchSplash: () => ipcRenderer.invoke('window:hold-launch-splash'),
    releaseLaunchSplash: () => ipcRenderer.invoke('window:release-launch-splash'),
    handoffToGame: (options) => ipcRenderer.invoke('window:handoff-to-game', options),
    clearMetroXReturn: () => ipcRenderer.invoke('window:clear-metrox-return'),
    watchGameFocus: (profileId, gameId) =>
      ipcRenderer.invoke('window:watch-game-focus', profileId, gameId),
    stopGameFocusWatch: () => ipcRenderer.invoke('window:stop-game-focus-watch'),
  },
  onGameWindowFocused: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('game:window-focused', listener)
    return () => ipcRenderer.removeListener('game:window-focused', listener)
  },
})
