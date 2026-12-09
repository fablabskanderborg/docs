function safeParseStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export const state = {
  lang: localStorage.getItem('ms_language') || 'da',
  theme: localStorage.getItem('ms_theme') || 'green-dark',
  viewMode: localStorage.getItem('ms_viewMode') || 'tree', // 'tree' | 'list'
  treeStyle: localStorage.getItem('ms_treeStyle') || 'hex', // 'hex' | 'molecular'
  selectedViewFilter: localStorage.getItem('ms_selectedViewFilter') || 'MAKER_DEFAULT',
  hiddenCats: safeParseStorage('ms_hiddenCats', []),

  // Bruger & roller ('student' | 'teacher' | 'superuser' | 'admin')
  user: null,
  role: 'student',
  userName: 'Gæst',
  userClassLabel: 'Intet hold',
  avatarPath: '',
  enrolledClasses: [],
  feedbackPointsEarned: 0,
  mentorPointsOnly: 0,
  mentorPointsEarned: 0,

  // Katalogdata & lokationsprofiler
  allSkills: [],
  locations: [],         // [{ id, name, description, workshopImages: [], branchItems: { [cat]: { title, description, imageUrl } } }]
  levelThresholds: {},   // `${lang}::${cat}::${level}` -> number
  skillConnections: [],  // [{ from_skill_id, to_skill_id, connection_type }]

  // Progression & dokumentation
  userProgress: {},      // skillId -> 'in_progress' | 'pending' | 'achieved'
  userVerifiedBy: {},    // skillId -> uuid
  userProofPaths: {},    // skillId -> storage path eller gammel base64
  signedUrlCache: {},    // path -> signedUrl

  // UI-tilstand for trævisninger
  expandedDomains: new Set(),
  expandedCategories: new Set(),
  manuallyExpandedBatches: {},

  // Elev-inspektion (lærer/superuser/admin)
  studentViewExpandedDomains: new Set(),
  studentViewExpandedCategories: new Set(),
  inspectedStudent: null,

  // Aktiv modal-udfordring
  activeSkill: null,
  activeSkillReadOnly: false,
  activeSkillProgressMap: null,
  activeSkillProofMap: null,
  activeNextSkill: null,
  activeSkillTab: 'desc',

  // Auth / hold-editor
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
