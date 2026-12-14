import { normalizeLang } from './config.js';

function safeParseStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export const state = {
  lang: normalizeLang(localStorage.getItem('ms_language')),
  theme: localStorage.getItem('ms_theme') || 'green-dark',
  viewMode: localStorage.getItem('ms_viewMode') || 'tree',
  treeStyle: localStorage.getItem('ms_treeStyle') || 'hex',
  selectedViewFilter: localStorage.getItem('ms_selectedViewFilter') || 'MAKER_DEFAULT',
  hiddenCats: safeParseStorage('ms_hiddenCats', []),

  user: null,
  role: 'student',
  userName: 'Gæst',
  userClassLabel: 'Intet hold',
  avatarPath: '',
  enrolledClasses: [],
  feedbackPointsEarned: 0,
  mentorPointsOnly: 0,
  mentorPointsEarned: 0,

  allSkills: [],
  locations: [],
  levelThresholds: {},
  skillConnections: [],

  userProgress: {},
  userVerifiedBy: {},
  userProofPaths: {},
  signedUrlCache: {},

  expandedDomains: new Set(),
  expandedCategories: new Set(),
  manuallyExpandedBatches: {},
  justExpandedBatch: null,
  justCollapsedBatch: null,
  knownCollapsedBatches: new Set(),
  knownCollapsedBatchesReady: false,

  studentViewExpandedDomains: new Set(),
  studentViewExpandedCategories: new Set(),
  inspectedStudent: null,

  activeSkill: null,
  activeSkillReadOnly: false,
  activeSkillProgressMap: null,
  activeSkillProofMap: null,
  activeNextSkill: null,
  activeSkillTab: 'desc',

  isSignUpMode: false,
  editingClassId: null
};

export const roles = {
  isAdmin: () => state.role === 'admin',
  isSuperuser: () => state.role === 'superuser',
  isTeacher: () => state.role === 'teacher',
  isStaff: () => ['teacher', 'superuser', 'admin'].includes(state.role),
  canManageClasses: () => ['teacher', 'superuser', 'admin'].includes(state.role),
  canEditOfficialTree: () => state.role === 'admin',
  canCreateAnyCustomSkill: () => ['superuser', 'admin'].includes(state.role)
};
