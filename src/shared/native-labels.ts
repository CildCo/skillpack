import type { AppLanguage } from '../core/types.js';

export interface NativeLabels {
  menu: {
    file: string;
    edit: string;
    view: string;
    window: string;
    help: string;
    closeWindow: string;
    quit: string;
    undo: string;
    redo: string;
    cut: string;
    copy: string;
    paste: string;
    selectAll: string;
    reload: string;
    forceReload: string;
    toggleDevTools: string;
    resetZoom: string;
    zoomIn: string;
    zoomOut: string;
    toggleFullScreen: string;
    minimize: string;
    close: string;
    settings: string;
    about: string;
  };
  about: {
    title: string;
    detail: string;
    ok: string;
  };
  dialog: {
    pickFolderTitle: string;
    pickFolderButton: string;
    exportTitle: string;
    exportButton: string;
    exportFilter: string;
    exportDefaultName: string;
    importTitle: string;
    importButton: string;
    importConfirmTitle: string;
    importConfirmButton: string;
    cancel: string;
    importNoTargetChanges: string;
    importAdded: string;
    importChanged: string;
    importRemoved: string;
    crashTitle: string;
    crashBody: string;
    crashReload: string;
    crashQuit: string;
  };
}

export const nativeLabels: Record<AppLanguage, NativeLabels> = {
  en: {
    menu: {
      file: 'File',
      edit: 'Edit',
      view: 'View',
      window: 'Window',
      help: 'Help',
      closeWindow: 'Close Window',
      quit: 'Quit',
      undo: 'Undo',
      redo: 'Redo',
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste',
      selectAll: 'Select All',
      reload: 'Reload',
      forceReload: 'Force Reload',
      toggleDevTools: 'Toggle Developer Tools',
      resetZoom: 'Actual Size',
      zoomIn: 'Zoom In',
      zoomOut: 'Zoom Out',
      toggleFullScreen: 'Toggle Full Screen',
      minimize: 'Minimize',
      close: 'Close',
      settings: 'Settings…',
      about: 'About skillpack',
    },
    about: {
      title: 'About skillpack',
      detail: 'Version {version}',
      ok: 'OK',
    },
    dialog: {
      pickFolderTitle: 'Select skill folder',
      pickFolderButton: 'Select folder',
      exportTitle: 'Export skillpack config',
      exportButton: 'Export',
      exportFilter: 'JSON files',
      exportDefaultName: 'skillpack-config.json',
      importTitle: 'Import skillpack config',
      importButton: 'Import',
      importConfirmTitle: 'Import config?',
      importConfirmButton: 'Replace config',
      cancel: 'Cancel',
      importNoTargetChanges: 'No target path changes.',
      importAdded: 'Added: {value}',
      importChanged: 'Changed: {value}',
      importRemoved: 'Removed: {value}',
      crashTitle: 'The window stopped working',
      crashBody: 'Details were written to {path}. You can reload the window.',
      crashReload: 'Reload',
      crashQuit: 'Quit',
    },
  },
  'zh-CN': {
    menu: {
      file: '文件',
      edit: '编辑',
      view: '视图',
      window: '窗口',
      help: '帮助',
      closeWindow: '关闭窗口',
      quit: '退出',
      undo: '撤销',
      redo: '重做',
      cut: '剪切',
      copy: '复制',
      paste: '粘贴',
      selectAll: '全选',
      reload: '重新加载',
      forceReload: '强制重新加载',
      toggleDevTools: '开发者工具',
      resetZoom: '实际大小',
      zoomIn: '放大',
      zoomOut: '缩小',
      toggleFullScreen: '全屏',
      minimize: '最小化',
      close: '关闭',
      settings: '设置…',
      about: '关于 skillpack',
    },
    about: {
      title: '关于 skillpack',
      detail: '版本 {version}',
      ok: '确定',
    },
    dialog: {
      pickFolderTitle: '选择 skill 文件夹',
      pickFolderButton: '选择文件夹',
      exportTitle: '导出 skillpack 配置',
      exportButton: '导出',
      exportFilter: 'JSON 文件',
      exportDefaultName: 'skillpack-config.json',
      importTitle: '导入 skillpack 配置',
      importButton: '导入',
      importConfirmTitle: '导入配置？',
      importConfirmButton: '替换配置',
      cancel: '取消',
      importNoTargetChanges: '目标路径没有变化。',
      importAdded: '新增：{value}',
      importChanged: '修改：{value}',
      importRemoved: '删除：{value}',
      crashTitle: '窗口已停止工作',
      crashBody: '详细信息已写入 {path}。可以重新加载窗口。',
      crashReload: '重新加载',
      crashQuit: '退出',
    },
  },
};
