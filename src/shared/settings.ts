import type { ModelCaps, ShellKind, ThinkingLevel } from './types'
import { DEFAULT_PRICING } from './pricing'

export interface Price { hit: number; miss: number; out: number }   // USD per 1M tokens

export interface Settings {
  version: 1
  theme: 'dark' | 'light'                 // default 'dark'
  defaultModel: string                     // '' = OpenDeck's default (DEFAULT_MODEL when a .env is read)
  defaultThinking: ThinkingLevel           // 'high'
  temperature: number                      // 1.0 (used only when thinking is off)
  maxOutputTokens: number                  // 0 = API default
  systemPrompt: string                     // '' (extra instructions added to every chat)
  defaultWorkingFolder: string             // '' = os.homedir()
  agent: { askBeforeBigTasks: boolean; reviewPlanFirst: boolean; maxSteps: number }   // true, false, 50
  images: { maxLongSide: number; jpegQuality: number; maxPerMessage: number; maxFileMB: number; toolImagesAsUserMessage: boolean }
                                           // 1280, 85, 10, 20, false
  terminal: { defaultShell: ShellKind; fontSize: number; gitBashPath: string }      // 'powershell', 14, ''
  shellTool: { defaultTimeoutSec: number; maxOutputChars: number }                  // 120, 12000
  control: { displayId: number | null; coordMode: 'pixels' | 'norm1000'; actionDelayMs: number;
             screenshotLongSide: number; keepScreenshots: number; minimizeMainWindow: boolean; hideBannerDuringCapture: boolean }
                                           // null, 'pixels', 400, 1280, 3, true, false
  context: { summarizeAtFraction: number; maxContextTokens: number }                // 0.85, 0 (= model limit)
  web: { searchProvider: 'openrouter' | 'deepseek' | 'duckduckgo'; searchResults: number; fetchMaxChars: number; searchPricePer1k: number; openrouterSearchModel: string }
                                           // 'openrouter', 8, 20000, 0.75 (DeepSeek Search's price), 'deepseek/deepseek-v4.1-flash'
  pricing: Record<string, { peak: Price; offPeak: Price }>                          // DEFAULT_PRICING
  modelCaps: Record<string, Partial<ModelCaps>>                                     // filled from DeepSeek's GET /models and image rejections
  modelFavorites: string[]                 // [] : starred models, shown in the model picker
  models: { warnOutputPerM: number }       // { warnOutputPerM: 10 } : Use asks first at or above this output price (USD per 1M)
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: 'dark',
  defaultModel: '',
  defaultThinking: 'high',
  temperature: 1.0,
  maxOutputTokens: 0,
  systemPrompt: '',
  defaultWorkingFolder: '',
  agent: { askBeforeBigTasks: true, reviewPlanFirst: false, maxSteps: 50 },
  images: { maxLongSide: 1280, jpegQuality: 85, maxPerMessage: 10, maxFileMB: 20, toolImagesAsUserMessage: false },
  terminal: { defaultShell: 'powershell', fontSize: 14, gitBashPath: '' },
  shellTool: { defaultTimeoutSec: 120, maxOutputChars: 12000 },
  control: {
    displayId: null, coordMode: 'pixels', actionDelayMs: 400, screenshotLongSide: 1280,
    keepScreenshots: 3, minimizeMainWindow: true, hideBannerDuringCapture: false
  },
  context: { summarizeAtFraction: 0.85, maxContextTokens: 0 },
  web: { searchProvider: 'openrouter', searchResults: 8, fetchMaxChars: 20000, searchPricePer1k: 0.75, openrouterSearchModel: 'deepseek/deepseek-v4.1-flash' },
  pricing: DEFAULT_PRICING,
  modelCaps: {},
  modelFavorites: [],
  models: { warnOutputPerM: 10 }
}
