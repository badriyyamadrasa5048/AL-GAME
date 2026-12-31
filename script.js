(function () {
    "use strict";

    /**
     * Madrasa Quiz App - Main Logic
     * No frameworks, vanilla JS.
     * Storage: LocalStorage
     */

    /* =========================================
       SUPABASE CONFIGURATION
       ========================================= */
    const SUPABASE_URL = 'https://fybannbgmcswczozqgmd.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_eC8JcTMp8tUPh1S4UfNL7A_OSDUvOIS';
    // Initialize Supabase only if the library is loaded
    let supabaseClient = null;
    try {
        if (window.supabase) {
            supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
            console.log('✅ Supabase Client Initialized');
        } else {
            console.warn('⚠️ Supabase library not found. Cloud sync disabled.');
        }
    } catch (e) {
        console.error('❌ Supabase initialization failed:', e.message);
    }

    /* =========================================
       SOUND MANAGER (Web Audio API)
       ========================================= */
    const SoundManager = {
        ctx: null,
        enabled: true,

        init() {
            try {
                const AudioContext = window.AudioContext || window.webkitAudioContext;
                this.ctx = new AudioContext();
            } catch (e) {
                console.error('Web Audio API not supported');
            }
        },

        toggle() {
            this.enabled = !this.enabled;
            return this.enabled;
        },

        playTone(freq, type, duration, startTime = 0) {
            if (!this.enabled || !this.ctx) return;
            if (this.ctx.state === 'suspended') this.ctx.resume();

            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();

            osc.type = type;
            osc.frequency.value = freq;

            osc.connect(gain);
            gain.connect(this.ctx.destination);

            osc.start(this.ctx.currentTime + startTime);

            gain.gain.setValueAtTime(0.1, this.ctx.currentTime + startTime);
            gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + startTime + duration);

            osc.stop(this.ctx.currentTime + startTime + duration);
        },

        playFlip() {
            this.playTone(800, 'sine', 0.1);
        },

        playButton() {
            this.playTone(400, 'sine', 0.05);
        },

        playSuccess() {
            this.playTone(523.25, 'sine', 0.2, 0);
            this.playTone(659.25, 'sine', 0.2, 0.1);
            this.playTone(783.99, 'sine', 0.4, 0.2);
        },

        playWrong() {
            this.playTone(200, 'sawtooth', 0.3, 0);
            this.playTone(150, 'sawtooth', 0.4, 0.2);
        },

        playPunishment() {
            this.playTone(100, 'square', 0.5);
        }
    };

    /* =========================================
       DATA MANAGER (LocalStorage)
       ========================================= */
    /* =========================================
       DATA MANAGER (LocalStorage + Supabase Sync)
       ========================================= */
    const DataManager = {
        isSyncing: false,

        async init() {
            console.log('📦 DataManager: Initializing...');
            // Initialize local storage if empty to prevent errors before sync
            if (!localStorage.getItem('madrasa_classes')) localStorage.setItem('madrasa_classes', JSON.stringify([]));
            if (!localStorage.getItem('madrasa_students')) localStorage.setItem('madrasa_students', JSON.stringify([]));
            if (!localStorage.getItem('madrasa_sets')) localStorage.setItem('madrasa_sets', JSON.stringify([]));
            if (!localStorage.getItem('madrasa_punishments')) localStorage.setItem('madrasa_punishments', JSON.stringify([]));
            if (!localStorage.getItem('madrasa_settings')) localStorage.setItem('madrasa_settings', JSON.stringify({ cardCount: 3 }));

            console.log('📦 DataManager: Local Storage Ready');
            // Initial sync from cloud (blocking for consistency on first load)
            await this.syncWithCloud();
        },

        uuid() {
            return Date.now().toString(36) + Math.random().toString(36).substr(2);
        },

        // UI Feedback for Sync Status
        showSyncing() {
            this.isSyncing = true;
            const icon = document.getElementById('icon-sync');
            if (icon) icon.classList.add('animate-spin');
        },

        hideSyncing() {
            this.isSyncing = false;
            const icon = document.getElementById('icon-sync');
            if (icon) icon.classList.remove('animate-spin');
        },

        async syncWithCloud() {
            if (!supabaseClient) {
                console.warn('📡 Supabase Client not available. Skipping sync.');
                return;
            }

            this.showSyncing();
            console.log('📡 Supabase Connection: Active. Fetching data...');

            try {
                // Fetch all tables
                const [classes, students, sets, punishments, settings] = await Promise.all([
                    supabaseClient.from('classes').select('*'),
                    supabaseClient.from('students').select('*'),
                    supabaseClient.from('question_sets').select('*'),
                    supabaseClient.from('punishments').select('*'),
                    supabaseClient.from('settings').select('*').eq('id', 'global').single()
                ]);

                console.log('📡 Supabase Data Received:', {
                    classes: classes.data?.length,
                    students: students.data?.length,
                    sets: sets.data?.length,
                    punishments: punishments.data?.length,
                    settings: !!settings.data
                });

                // If we have cloud data, update local storage
                if (classes.data) localStorage.setItem('madrasa_classes', JSON.stringify(classes.data));
                if (students.data) localStorage.setItem('madrasa_students', JSON.stringify(students.data));
                if (sets.data) localStorage.setItem('madrasa_sets', JSON.stringify(sets.data));
                if (punishments.data) localStorage.setItem('madrasa_punishments', JSON.stringify(punishments.data));
                if (settings.data) localStorage.setItem('madrasa_settings', JSON.stringify(settings.data));

                console.log('✅ Sync complete: Local Storage Updated from Cloud');
            } catch (e) {
                console.error('❌ Cloud synchronization failed:', e.message);
            } finally {
                this.hideSyncing();
                // ONLY Refresh UI if we are on the Home screen to avoid disrupting gameplay
                if (window.App && typeof App.renderHome === 'function' &&
                    (!App.currentView || App.currentView === 'home')) {
                    App.renderHome();
                }
            }
        },

        // Background push helper to avoid blocking UI
        async push(table, id, data) {
            if (!supabaseClient) return;
            try {
                const { error } = await supabaseClient.from(table).upsert({ id, ...data });
                if (error) throw error;
            } catch (e) {
                console.error(`Failed to push to ${table}`, e);
            }
        },

        // Background delete helper
        async remove(table, id) {
            if (!supabaseClient) return;
            try {
                await supabaseClient.from(table).delete().eq('id', id);
            } catch (e) {
                console.error(`Failed to delete from ${table}`, e);
            }
        },

        /* --- CLASSES --- */
        getClasses() {
            try {
                const val = localStorage.getItem('madrasa_classes');
                return val ? JSON.parse(val) : [];
            } catch (e) { return []; }
        },
        addClass(name) {
            const id = this.uuid();
            const list = this.getClasses();
            const newClass = { id, name };
            list.push(newClass);
            localStorage.setItem('madrasa_classes', JSON.stringify(list));
            this.push('classes', id, { name });
        },
        deleteClass(id) {
            const list = this.getClasses().filter(c => c.id !== id);
            localStorage.setItem('madrasa_classes', JSON.stringify(list));
            this.remove('classes', id);

            // Background cleanup students
            const students = this.getStudentsRaw();
            const filteredStudents = students.filter(s => s.classId !== id);
            localStorage.setItem('madrasa_students', JSON.stringify(filteredStudents));
            // Supabase CASCADE should handle the database side if defined, but we'll be safe
        },
        updateClass(id, newName) {
            const list = this.getClasses();
            const idx = list.findIndex(c => c.id === id);
            if (idx > -1) {
                list[idx].name = newName;
                localStorage.setItem('madrasa_classes', JSON.stringify(list));
                this.push('classes', id, { name: newName });
            }
        },

        /* --- STUDENTS --- */
        getStudentsRaw() {
            try {
                const val = localStorage.getItem('madrasa_students');
                return val ? JSON.parse(val) : [];
            } catch (e) { return []; }
        },
        getStudents(classId) { return this.getStudentsRaw().filter(s => s.classId === classId); },
        getStudent(id) {
            const student = this.getStudentsRaw().find(s => s.id === id);
            if (!student) console.warn('⚠️ DataManager: Student not found for ID', id);
            return student;
        },
        addStudent(classId, name, photo) {
            const id = this.uuid();
            const list = this.getStudentsRaw();
            const student = {
                id,
                classId,
                name,
                photo,
                totalPunishments: 0,
                totalCorrect: 0,
                history: [],
                answeredQuestions: {}
            };
            list.push(student);
            localStorage.setItem('madrasa_students', JSON.stringify(list));
            this.push('students', id, student);
        },
        deleteStudent(id) {
            const list = this.getStudentsRaw().filter(s => s.id !== id);
            localStorage.setItem('madrasa_students', JSON.stringify(list));
            this.remove('students', id);
        },
        updateStudent(id, updates) {
            const list = this.getStudentsRaw();
            const idx = list.findIndex(s => s.id === id);
            if (idx > -1) {
                list[idx] = { ...list[idx], ...updates };
                localStorage.setItem('madrasa_students', JSON.stringify(list));
                this.push('students', id, list[idx]);
            }
        },
        addPunishmentToStudent(studentId, punishmentName, count, questionText, questionSetId = null) {
            const list = this.getStudentsRaw();
            const idx = list.findIndex(s => s.id === studentId);
            if (idx > -1) {
                list[idx].totalPunishments += 1;
                const now = new Date();
                list[idx].history.unshift({
                    id: this.uuid(),
                    date: now.toISOString(),
                    timestamp: now.getTime(),
                    type: 'punishment',
                    status: 'pending',
                    name: punishmentName,
                    count: count,
                    question: questionText || 'Unknown Question',
                    questionSetId: questionSetId
                });
                localStorage.setItem('madrasa_students', JSON.stringify(list));
                this.push('students', studentId, list[idx]);
            }
        },
        addCorrectAnswerToStudent(studentId, questionText, questionSetId = null) {
            const list = this.getStudentsRaw();
            const idx = list.findIndex(s => s.id === studentId);
            if (idx > -1) {
                if (!list[idx].totalCorrect) list[idx].totalCorrect = 0;
                list[idx].totalCorrect += 1;
                const now = new Date();
                list[idx].history.unshift({
                    id: this.uuid(),
                    date: now.toISOString(),
                    timestamp: now.getTime(),
                    type: 'correct',
                    status: 'completed',
                    name: 'Correct Answer',
                    count: 0,
                    question: questionText || 'Unknown Question',
                    questionSetId: questionSetId
                });
                localStorage.setItem('madrasa_students', JSON.stringify(list));
                this.push('students', studentId, list[idx]);
            }
        },
        markPunishmentComplete(studentId, historyId) {
            const list = this.getStudentsRaw();
            const sIdx = list.findIndex(s => s.id === studentId);
            if (sIdx > -1) {
                const hIdx = list[sIdx].history.findIndex(h => h.id === historyId);
                if (hIdx > -1) {
                    list[sIdx].history[hIdx].status = 'completed';
                    list[sIdx].history[hIdx].completedDate = new Date().toISOString();
                    localStorage.setItem('madrasa_students', JSON.stringify(list));
                    this.push('students', studentId, list[sIdx]);
                }
            }
        },

        /* --- QUESTION SETS --- */
        getSets() {
            try {
                const val = localStorage.getItem('madrasa_sets');
                return val ? JSON.parse(val) : [];
            } catch (e) { return []; }
        },
        addSet(name) {
            const id = this.uuid();
            const list = this.getSets();
            const set = { id, name, questions: [], allowRepeat: true };
            list.push(set);
            localStorage.setItem('madrasa_sets', JSON.stringify(list));
            this.push('question_sets', id, set);
        },
        deleteSet(id) {
            const list = this.getSets().filter(s => s.id !== id);
            localStorage.setItem('madrasa_sets', JSON.stringify(list));
            this.remove('question_sets', id);
        },
        updateSet(id, questions) {
            const list = this.getSets();
            const idx = list.findIndex(s => s.id === id);
            if (idx > -1) {
                list[idx].questions = questions;
                localStorage.setItem('madrasa_sets', JSON.stringify(list));
                this.push('question_sets', id, list[idx]);
            }
        },
        saveSetRepeat(id, allowRepeat) {
            const list = this.getSets();
            const idx = list.findIndex(s => s.id === id);
            if (idx > -1) {
                list[idx].allowRepeat = allowRepeat;
                localStorage.setItem('madrasa_sets', JSON.stringify(list));
                this.push('question_sets', id, list[idx]);
            }
        },

        /* --- PUNISHMENTS --- */
        getPunishments() {
            try {
                const val = localStorage.getItem('madrasa_punishments');
                return val ? JSON.parse(val) : [];
            } catch (e) { return []; }
        },
        addPunishment(name, min, max) {
            const id = this.uuid();
            const list = this.getPunishments();
            const p = { id, name, min: parseInt(min), max: parseInt(max) };
            list.push(p);
            localStorage.setItem('madrasa_punishments', JSON.stringify(list));
            this.push('punishments', id, p);
        },
        deletePunishment(id) {
            const list = this.getPunishments().filter(p => p.id !== id);
            localStorage.setItem('madrasa_punishments', JSON.stringify(list));
            this.remove('punishments', id);
        },

        /* --- SETTINGS --- */
        getSettings() {
            try {
                const val = localStorage.getItem('madrasa_settings');
                return val ? JSON.parse(val) : { cardCount: 3 };
            } catch (e) { return { cardCount: 3 }; }
        },
        saveSettings(settings) {
            localStorage.setItem('madrasa_settings', JSON.stringify(settings));
            this.push('settings', 'global', settings);
        },

        resetAll() {
            localStorage.clear();
            if (window.supabase) {
                // Optional: reset cloud as well? Usually no, but we could add a clear cloud button
            }
            location.reload();
        }
    };

    /* =========================================
       APP CONTROLLER
       ========================================= */
    const App = {
        currentClassId: null,
        currentStudentId: null,
        selectedSetId: null,
        historyStudentId: null,
        currentQuestionText: null,
        deferredInstallPrompt: null, // Store install prompt

        async init() {
            console.log('🚀 App: Starting Initialization...');
            this.cacheDOM(); // Cache DOM first
            this.bindEvents(); // Bind events immediately so buttons work even while syncing
            this.setupPWAInstall(); // Setup PWA install

            console.log('🔊 App: Initializing Sound...');
            SoundManager.init();

            console.log('🖼️ App: Rendering initial UI...');
            this.loadSettings();
            this.renderHome();

            console.log('☁️ App: Starting Cloud Sync...');
            try {
                await DataManager.init();
                console.log('☁️ App: Sync Finished, Refreshing UI...');
                this.loadSettings();
                this.initQuestionTypeLabels();
                this.renderHome();
            } catch (e) {
                console.error('❌ App: Initial sync failed:', e);
            }

            if (DataManager.getPunishments().length === 0) {
                DataManager.addPunishment('SubhanAllah', 33, 33);
                DataManager.addPunishment('Sit-ups', 5, 20);
            }
        },

        initQuestionTypeLabels() {
            const textLabel = document.querySelector('input[name="question-type"][value="text"]')?.parentElement?.querySelector('.text-type-badge');
            const mcqLabel = document.querySelector('input[name="question-type"][value="mcq"]')?.parentElement?.querySelector('.text-type-badge');

            if (textLabel) textLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg> Text';
            if (mcqLabel) mcqLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg> MCQ';
        },

        loadSettings() {
            // Load card count setting to input
            const settings = DataManager.getSettings();
            const cardCountInput = document.getElementById('setting-card-count');
            if (cardCountInput) {
                cardCountInput.value = settings.cardCount || 3;
            }
        },

        setupPWAInstall() {
            // Listen for beforeinstallprompt event
            window.addEventListener('beforeinstallprompt', (e) => {
                // Prevent default browser install prompt
                e.preventDefault();
                // Store the event for later use
                this.deferredInstallPrompt = e;
                // Show install button
                const installBtn = document.getElementById('btn-install-app');
                if (installBtn) {
                    installBtn.classList.remove('hidden');
                }
            });

            // Hide install button if app is already installed
            window.addEventListener('appinstalled', () => {
                const installBtn = document.getElementById('btn-install-app');
                if (installBtn) {
                    installBtn.classList.add('hidden');
                }
                this.deferredInstallPrompt = null;
                this.toast('App installed successfully! 🎉');
            });

            // Check if running as installed PWA
            if (window.matchMedia('(display-mode: standalone)').matches) {
                const installBtn = document.getElementById('btn-install-app');
                if (installBtn) {
                    installBtn.classList.add('hidden');
                }
            }
        },

        async installApp() {
            if (!this.deferredInstallPrompt) {
                this.toast('App is already installed or cannot be installed');
                return;
            }

            // Show the install prompt
            this.deferredInstallPrompt.prompt();

            // Wait for the user's response
            const { outcome } = await this.deferredInstallPrompt.userChoice;

            if (outcome === 'accepted') {
                console.log('User accepted the install prompt');
            } else {
                console.log('User dismissed the install prompt');
            }

            // Clear the deferred prompt
            this.deferredInstallPrompt = null;

            // Hide install button
            const installBtn = document.getElementById('btn-install-app');
            if (installBtn) {
                installBtn.classList.add('hidden');
            }
        },

        // ... (cacheDOM and bindEvents remain same, skipping to keep chunk small. wait, replace_file_content needs contiguous block. I must be careful.) 
        // The previous prompt had `cacheDOM`, `bindEvents` etc.  
        // I will target specific blocks instead of the whole file. 

        cacheDOM() {
            this.dom = {
                views: {
                    home: document.getElementById('view-home'),
                    classDetail: document.getElementById('view-class-detail'),
                    quiz: document.getElementById('view-quiz'),
                    admin: document.getElementById('view-admin'),
                    profile: document.getElementById('view-student-profile'),
                    dashboard: document.getElementById('view-dashboard'),
                    setEditor: document.getElementById('view-set-editor')
                },
                homeClassGrid: document.getElementById('class-list-grid'),
                studentListGrid: document.getElementById('student-list-grid'),
                quiz: {
                    photo: document.getElementById('quiz-student-photo'),
                    name: document.getElementById('quiz-student-name'),
                    stats: document.getElementById('quiz-student-stats'),
                    phase1: document.getElementById('question-phase'),
                    phase2: document.getElementById('punishment-phase'),
                    questionContainer: document.getElementById('question-cards-container'),
                    questionDisplay: document.getElementById('active-question-display'),
                    mcqContainer: document.getElementById('mcq-answer-container'),
                    questionText: document.getElementById('question-text'),
                    punishmentContainer: document.getElementById('punishment-cards-container'),
                    punishmentAction: document.getElementById('punishment-action-area'),
                    punishmentName: document.getElementById('punishment-name-display'),
                    punishmentCount: document.getElementById('punishment-count-display'),
                    btnWrong: document.getElementById('btn-answer-wrong'),
                    btnCorrect: document.getElementById('btn-answer-correct'),
                    btnConfirm: document.getElementById('btn-confirm-punishment')
                },
                admin: {
                    classList: document.getElementById('admin-class-list'),
                    studentList: document.getElementById('admin-student-list'),
                    setList: document.getElementById('admin-set-list'),
                    punishmentList: document.getElementById('admin-punishment-list'),
                    classSelect: document.getElementById('admin-select-class'),
                    questionList: document.getElementById('admin-question-list'),
                    questionCountBadge: document.getElementById('question-count-badge'),
                    historyList: document.getElementById('admin-history-list')
                }
            };
            console.log('🏗️ App: DOM Caching Successful');
        },

        bindEvents() {
            console.log('🔗 App: Binding Button Events...');

            const bind = (id, fn) => {
                const el = document.getElementById(id);
                if (el) {
                    el.onclick = fn;
                } else {
                    console.warn(`⚠️ App: Element #${id} not found for binding`);
                }
            };

            bind('btn-home', () => { console.log('🖱️ Button Click: Home'); SoundManager.playButton(); this.renderHome(); });
            bind('btn-admin', () => { console.log('🖱️ Button Click: Admin'); SoundManager.playButton(); this.renderAdmin(); });
            bind('btn-global-history', () => { console.log('🖱️ Button Click: History'); SoundManager.playButton(); this.showGlobalHistory(); });
            bind('btn-dashboard', () => { console.log('🖱️ Button Click: Dashboard'); SoundManager.playButton(); this.renderDashboard(); });

            bind('btn-sound-toggle', () => {
                console.log('🖱️ Button Click: Sound Toggle');
                const on = SoundManager.toggle();
                document.getElementById('icon-sound-on').classList.toggle('hidden', !on);
                document.getElementById('icon-sound-off').classList.toggle('hidden', on);
                if (on && SoundManager.ctx.state === 'suspended') SoundManager.ctx.resume();
            });

            bind('btn-install-app', () => {
                console.log('🖱️ Button Click: Install App');
                SoundManager.playButton();
                this.installApp();
            });

            bind('btn-sync-data', () => {
                console.log('🖱️ Button Click: Manual Sync');
                SoundManager.playButton();
                this.toast('Syncing with cloud...');
                DataManager.syncWithCloud();
            });

            // Admin Tabs
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.onclick = () => {
                    SoundManager.playButton();
                    document.querySelectorAll('.tab-btn').forEach(b => {
                        b.classList.remove('active', 'gradient-primary', 'text-white', 'shadow-md');
                        b.classList.add('text-slate-600', 'bg-white');
                    });
                    document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));

                    btn.classList.add('active', 'gradient-primary', 'text-white', 'shadow-md');
                    btn.classList.remove('text-slate-600', 'bg-white');
                    document.getElementById(btn.dataset.tab).classList.remove('hidden');
                };
            });

            document.getElementById('btn-add-class').onclick = () => this.handleAdminAddClass();
            document.getElementById('btn-add-student').onclick = () => this.handleAdminAddStudent();
            document.getElementById('input-student-photo').onchange = (e) => {
                if (e.target.files[0]) document.getElementById('file-name-display').textContent = e.target.files[0].name;
            };
            document.getElementById('admin-select-class').onchange = () => this.renderAdminStudentList();

            document.getElementById('btn-add-set').onclick = () => this.handleAdminAddSet();
            document.getElementById('btn-add-set').onclick = () => this.handleAdminAddSet();
            document.getElementById('btn-add-question').onclick = () => this.handleAdminAddQuestion();
            document.getElementById('btn-cancel-edit-question').onclick = () => this.cancelEditQuestion();

            document.getElementById('btn-add-punishment').onclick = () => this.handleAdminAddPunishment();

            // Question type toggle
            document.querySelectorAll('input[name="question-type"]').forEach(radio => {
                radio.onchange = (e) => {
                    const mcqContainer = document.getElementById('mcq-options-container');
                    const textRadio = document.querySelector('input[name="question-type"][value="text"]');
                    const mcqRadio = document.querySelector('input[name="question-type"][value="mcq"]');

                    // Get the label divs
                    const textLabel = textRadio?.parentElement?.querySelector('.text-type-badge');
                    const mcqLabel = mcqRadio?.parentElement?.querySelector('.text-type-badge');

                    if (e.target.value === 'mcq') {
                        mcqContainer.classList.remove('hidden');

                        // Update visual states
                        if (mcqLabel) {
                            mcqLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg> MCQ';
                            mcqLabel.classList.add('bg-gradient-to-r', 'from-green-500', 'to-emerald-600', 'text-white', 'font-black');
                            mcqLabel.classList.remove('text-slate-500');
                        }
                        if (textLabel) {
                            textLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg> Text';
                            textLabel.classList.remove('bg-gradient-to-r', 'from-green-500', 'to-emerald-600', 'text-white', 'font-black');
                            textLabel.classList.add('text-slate-500');
                        }
                    } else {
                        mcqContainer.classList.add('hidden');

                        // Update visual states
                        if (textLabel) {
                            textLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg> Text';
                            textLabel.classList.add('bg-gradient-to-r', 'from-green-500', 'to-emerald-600', 'text-white', 'font-black');
                            textLabel.classList.remove('text-slate-500');
                        }
                        if (mcqLabel) {
                            mcqLabel.innerHTML = '<svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg> MCQ';
                            mcqLabel.classList.remove('bg-gradient-to-r', 'from-green-500', 'to-emerald-600', 'text-white', 'font-black');
                            mcqLabel.classList.add('text-slate-500');
                        }
                    }
                };
            });

            document.getElementById('setting-card-count').onchange = (e) => {
                let s = DataManager.getSettings();
                s.cardCount = parseInt(e.target.value);
                DataManager.saveSettings(s);
            };
            document.getElementById('btn-reset-data').onclick = () => {
                if (confirm('Are you sure? This will delete EVERYTHING.')) {
                    DataManager.resetAll();
                    window.location.reload();
                }
            };

            document.getElementById('btn-close-history').onclick = () => document.getElementById('modal-student-history').classList.add('hidden');
            document.getElementById('btn-apply-filter').onclick = () => this.filterHistory();
            document.getElementById('btn-filter-today').onclick = () => this.filterHistoryToday();

            this.dom.quiz.btnCorrect.onclick = () => this.handleQuizCorrect();
            this.dom.quiz.btnWrong.onclick = () => this.handleQuizWrong();
            this.dom.quiz.btnConfirm.onclick = () => this.finishTurn();

            document.getElementById('btn-back-profile').onclick = () => {
                SoundManager.playButton();
                this.renderClassDetail(this.currentClassId);
            };
        },

        showView(viewName) {
            Object.values(this.dom.views).forEach(el => el && el.classList.add('hidden'));
            if (this.dom.views[viewName]) this.dom.views[viewName].classList.remove('hidden');
            window.scrollTo(0, 0);

            // Header and App Container Full Screen Logic
            const header = document.getElementById('main-header');
            const app = document.getElementById('app');

            if (viewName === 'quiz' || viewName === 'setEditor') {
                document.body.classList.remove('p-4', 'sm:p-4');
                document.body.classList.add('p-0');
                header.classList.add('hidden');
                app.classList.remove('max-w-6xl', 'h-[95vh]', 'h-[100dvh]', 'sm:h-[95vh]', 'rounded-3xl', 'sm:rounded-3xl', 'my-4', 'shadow-2xl', 'glass-effect');
                app.classList.add('h-[100dvh]', 'w-screen', 'rounded-none', 'bg-slate-50');
            } else {
                document.body.classList.remove('p-4');
                document.body.classList.add('p-0', 'sm:p-4');
                header.classList.remove('hidden');
                app.classList.remove('h-screen', 'w-screen', 'h-[95vh]', 'rounded-3xl', 'bg-slate-50');
                app.classList.add('max-w-6xl', 'h-[100dvh]', 'sm:h-[95vh]', 'rounded-none', 'sm:rounded-3xl', 'shadow-2xl', 'glass-effect');
            }
        },

        // Generic Confirmation Modal System
        showConfirm(options) {
            const {
                title = 'Confirm Action',
                message = 'Are you sure you want to proceed?',
                confirmText = 'Confirm',
                confirmColor = 'gradient-danger', // or 'gradient-success', 'gradient-primary'
                icon = 'warning', // 'warning', 'danger', 'success', 'question'
                onConfirm = () => { }
            } = options;

            // Store the callback
            this.pendingConfirmAction = onConfirm;

            // Set modal content
            document.getElementById('confirm-title').textContent = title;
            document.getElementById('confirm-message').textContent = message;

            const confirmBtn = document.getElementById('confirm-action-btn');
            confirmBtn.textContent = confirmText;
            confirmBtn.className = `flex-1 py-2.5 sm:py-4 text-sm sm:text-base rounded-lg sm:rounded-xl ${confirmColor} text-white font-bold shadow-lg hover:shadow-xl active:scale-95 transition-all`;

            // Set icon
            const iconContainer = document.getElementById('confirm-icon-container');
            const icons = {
                warning: {
                    bg: 'bg-orange-500',
                    svg: `<svg class="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                    <path d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
                </svg>`
                },
                danger: {
                    bg: 'gradient-danger',
                    svg: `<svg class="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="3">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="15" y1="9" x2="9" y2="15"></line>
                    <line x1="9" y1="9" x2="15" y2="15"></line>
                </svg>`
                },
                success: {
                    bg: 'gradient-success',
                    svg: `<svg class="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="3">
                    <polyline points="20 6 9 17 4 12"></polyline>
                </svg>`
                },
                question: {
                    bg: 'gradient-primary',
                    svg: `<svg class="w-12 h-12 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                    <circle cx="12" cy="12" r="10"></circle>
                    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
                    <line x1="12" y1="17" x2="12.01" y2="17"></line>
                </svg>`
                }
            };

            const selectedIcon = icons[icon] || icons.warning;
            iconContainer.className = `w-20 h-20 rounded-full ${selectedIcon.bg} mx-auto mb-6 flex items-center justify-center`;
            iconContainer.innerHTML = selectedIcon.svg;

            // Show modal
            document.getElementById('generic-confirm-modal').classList.remove('hidden');
        },

        closeGenericConfirm() {
            document.getElementById('generic-confirm-modal').classList.add('hidden');
            this.pendingConfirmAction = null;
        },

        executeConfirmedAction() {
            if (this.pendingConfirmAction) {
                this.pendingConfirmAction();
                this.closeGenericConfirm();
            }
        },

        // Example usage for delete operations
        confirmDelete(itemType, itemName, deleteCallback) {
            this.showConfirm({
                title: `Delete ${itemType}?`,
                message: `Are you sure you want to delete "${itemName}"? This action cannot be undone.`,
                confirmText: 'Yes, Delete',
                confirmColor: 'gradient-danger',
                icon: 'danger',
                onConfirm: deleteCallback
            });
        },

        toast(msg) {
            const t = document.getElementById('toast');
            const m = document.getElementById('toast-msg');
            if (!m) return;
            m.innerText = msg;
            t.classList.remove('hidden');
            t.classList.add('flex');
            setTimeout(() => {
                t.classList.add('hidden');
                t.classList.remove('flex');
            }, 3000);
        },

        renderHome() {
            if (!this.dom || !this.dom.homeClassGrid) return;
            this.showView('home');
            const list = DataManager.getClasses();
            const container = this.dom.homeClassGrid;
            container.innerHTML = '';

            if (list.length === 0) {
                document.getElementById('no-classes-msg').classList.remove('hidden');
            } else {
                document.getElementById('no-classes-msg').classList.add('hidden');
            }

            const gradients = [
                'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
                'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
                'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
                'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
                'linear-gradient(135deg, #30cfd0 0%, #330867 100%)'
            ];

            list.forEach((c, idx) => {
                const students = DataManager.getStudents(c.id);
                const div = document.createElement('div');
                div.className = 'class-card glass-effect rounded-2xl sm:rounded-3xl overflow-hidden cursor-pointer hover:shadow-2xl transition-all group border-2 border-white shadow-lg animate-float-in';
                div.style.animationDelay = `${idx * 100}ms`;

                div.innerHTML = `
                <div class="h-20 sm:h-32 relative overflow-hidden" style="background: ${gradients[idx % gradients.length]}">
                    <div class="absolute inset-0 bg-black/10"></div>
                    <div class="absolute inset-0 flex items-center justify-center">
                        <svg class="w-12 h-12 sm:w-20 sm:h-20 text-white opacity-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M22 10v6M2 10l10-5 10 5-10 5z"></path>
                            <path d="M6 12v5c3 3 9 3 12 0v-5"></path>
                        </svg>
                    </div>
                    <div class="absolute bottom-2 left-3 sm:bottom-4 sm:left-6">
                        <h3 class="text-lg sm:text-3xl font-black text-white drop-shadow-lg leading-tight">Class ${c.name}</h3>
                    </div>
                </div>
                <div class="p-2.5 sm:p-6 bg-white">
                    <div class="flex items-center justify-between gap-1">
                        <div class="flex items-center gap-1 sm:gap-2 text-slate-600">
                            <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/>
                            </svg>
                            <span class="text-sm sm:text-lg font-bold">${students.length}</span>
                        </div>
                        <div class="flex items-center gap-1 sm:gap-2 px-2 py-1 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl bg-gradient-to-r from-slate-50 to-slate-100 border border-slate-200">
                            <span class="text-[10px] sm:text-xs font-black text-slate-500 uppercase tracking-wider">Open</span>
                            <svg class="w-3 h-3 sm:w-4 sm:h-4 text-slate-600 group-hover:translate-x-1 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                <path d="M5 12h14M12 5l7 7-7 7"/>
                            </svg>
                        </div>
                    </div>
                </div>
            `;
                div.onclick = () => { SoundManager.playButton(); this.renderClassDetail(c.id); };
                container.appendChild(div);
            });
        },

        getLocalDateKey(dateObj = new Date()) {
            const y = dateObj.getFullYear();
            const m = String(dateObj.getMonth() + 1).padStart(2, '0');
            const d = String(dateObj.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        },

        renderDashboard(filterMode = null, selectedDate = null, selectedClassId = null, selectedSetId = null) {
            this.showView('dashboard');
            const container = document.getElementById('dashboard-content');
            container.innerHTML = '';

            // Backward-compatible: if first arg looks like a YYYY-MM-DD date string, treat as 'date' mode
            if (typeof filterMode === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(filterMode)) {
                selectedSetId = selectedDate;
                selectedDate = filterMode;
                filterMode = 'date';
            }

            const classes = DataManager.getClasses();
            const allSets = DataManager.getSets();
            const today = new Date();
            const todayKey = this.getLocalDateKey(today);

            // Persist dashboard filter state across clicks
            if (!this.dashboardState) {
                this.dashboardState = {
                    mode: 'daily',
                    date: todayKey,
                    classId: classes.length > 0 ? classes[0].id : '',
                    setId: ''
                };
            }

            const mode = filterMode || this.dashboardState.mode || 'daily';
            const dateStr = selectedDate !== null ? (selectedDate || todayKey) : (this.dashboardState.date || todayKey);
            let classId = selectedClassId !== null ? selectedClassId : this.dashboardState.classId;
            const setId = selectedSetId !== null ? selectedSetId : (this.dashboardState.setId || '');

            // Always pick a valid class for class-wise ranking
            if (!classes.some(c => c.id === classId)) {
                classId = classes.length > 0 ? classes[0].id : '';
            }
            const validSetId = allSets.some(s => s.id === setId) ? setId : '';

            this.dashboardState = { mode, date: dateStr, classId, setId: validSetId };

            // Build filter panel
            const filterDiv = document.createElement('div');
            filterDiv.className = 'mb-3 sm:mb-6 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl shadow-lg border-2 border-slate-100 space-y-2.5 sm:space-y-4';

            const setOptions = allSets.map(s =>
                `<option value="${s.id}" ${validSetId === s.id ? 'selected' : ''}>${s.name}</option>`
            ).join('');

            const classPills = classes.map(c => {
                const active = c.id === classId;
                return `<button type="button" data-rank-class="${c.id}"
                    class="px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl text-xs sm:text-sm font-black whitespace-nowrap transition-all flex-shrink-0 ${active
                        ? 'gradient-primary text-white shadow-md'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}">
                    Class ${c.name}
                </button>`;
            }).join('');

            const formatShortDate = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
            let periodStart = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
            let periodEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
            let periodLabel = `Today (${formatShortDate(today)})`;

            if (mode === 'weekly') {
                periodStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6, 0, 0, 0, 0);
                periodEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
                periodLabel = `Weekly (${formatShortDate(periodStart)} – ${formatShortDate(periodEnd)})`;
            } else if (mode === 'date') {
                const [yy, mm, dd] = dateStr.split('-').map(Number);
                const picked = new Date(yy, (mm || 1) - 1, dd || 1);
                periodStart = new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), 0, 0, 0, 0);
                periodEnd = new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), 23, 59, 59, 999);
                periodLabel = picked.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
            }

            const modeBtnClass = (m) => `flex-1 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs sm:text-sm font-black transition-all ${mode === m
                ? 'gradient-primary text-white shadow-md'
                : 'text-slate-600 hover:bg-white'}`;

            filterDiv.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div class="w-9 h-9 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center flex-shrink-0">
                        <svg class="w-4 h-4 sm:w-6 sm:h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                            <line x1="16" y1="2" x2="16" y2="6"></line>
                            <line x1="8" y1="2" x2="8" y2="6"></line>
                            <line x1="3" y1="10" x2="21" y2="10"></line>
                        </svg>
                    </div>
                    <div class="min-w-0">
                        <h3 class="text-sm sm:text-lg font-black text-slate-800 leading-tight truncate">Class-wise Rankings</h3>
                        <p class="text-[11px] sm:text-sm text-slate-500 font-medium truncate">${periodLabel}</p>
                    </div>
                </div>
            </div>

            ${classes.length > 0 ? `
                <div>
                    <label class="block text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Class</label>
                    <div class="flex overflow-x-auto gap-1.5 sm:gap-2 pb-1 hide-scrollbar">
                        ${classPills}
                    </div>
                </div>
            ` : ''}

            <div>
                <label class="block text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Filter</label>
                <div class="flex gap-1 p-1 bg-slate-100 rounded-xl">
                    <button type="button" data-rank-mode="daily" class="${modeBtnClass('daily')}">Daily</button>
                    <button type="button" data-rank-mode="weekly" class="${modeBtnClass('weekly')}">Weekly</button>
                    <button type="button" data-rank-mode="date" class="${modeBtnClass('date')}">Date</button>
                </div>
            </div>

            <div class="grid grid-cols-1 ${mode === 'date' ? 'sm:grid-cols-2' : ''} gap-2 sm:gap-3 items-end">
                ${mode === 'date' ? `
                    <div>
                        <label class="block text-[10px] sm:text-xs font-bold text-slate-500 mb-1">Select Date</label>
                        <input type="date" id="ranking-date-picker" value="${dateStr}" 
                            class="w-full px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-base rounded-lg sm:rounded-xl border-2 border-slate-200 focus:border-primary-400 focus:outline-none font-bold text-slate-700">
                    </div>
                ` : ''}
                <div>
                    <label class="block text-[10px] sm:text-xs font-bold text-slate-500 mb-1">Question Set (Optional)</label>
                    <select id="ranking-set-picker" 
                        class="w-full px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-base rounded-lg sm:rounded-xl border-2 border-slate-200 focus:border-primary-400 focus:outline-none font-bold text-slate-700 bg-white">
                        <option value="">All Sets</option>
                        ${setOptions}
                    </select>
                </div>
            </div>
        `;
            container.appendChild(filterDiv);

            // Bind class pills
            filterDiv.querySelectorAll('[data-rank-class]').forEach(btn => {
                btn.onclick = () => {
                    SoundManager.playButton();
                    this.renderDashboard(mode, dateStr, btn.dataset.rankClass, validSetId);
                };
            });
            // Bind Daily / Weekly / Date buttons
            filterDiv.querySelectorAll('[data-rank-mode]').forEach(btn => {
                btn.onclick = () => {
                    SoundManager.playButton();
                    this.renderDashboard(btn.dataset.rankMode, dateStr, classId, validSetId);
                };
            });
            // Bind Date picker
            const datePicker = filterDiv.querySelector('#ranking-date-picker');
            if (datePicker) {
                datePicker.onchange = (e) => {
                    this.renderDashboard('date', e.target.value || todayKey, classId, validSetId);
                };
            }
            // Bind Question set picker
            const setPicker = filterDiv.querySelector('#ranking-set-picker');
            if (setPicker) {
                setPicker.onchange = (e) => {
                    this.renderDashboard(mode, dateStr, classId, e.target.value || '');
                };
            }

            if (classes.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'text-center py-12 text-slate-400';
                empty.innerHTML = `<p class="text-base sm:text-xl font-bold">No Classes Yet</p><p class="text-xs sm:text-sm mt-1">Add classes and students to see rankings</p>`;
                container.appendChild(empty);
                return;
            }

            const selectedClass = classes.find(c => c.id === classId);
            const students = DataManager.getStudents(classId);

            // Heading for selected class
            const heading = document.createElement('div');
            heading.className = 'flex items-center justify-between px-1';
            heading.innerHTML = `
                <h4 class="text-sm sm:text-lg font-black text-slate-700">Class ${selectedClass.name}</h4>
                <span class="text-[11px] sm:text-xs font-bold text-slate-500">${students.length} Students</span>
            `;
            container.appendChild(heading);

            if (students.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'text-center py-12 text-slate-400 bg-white/70 rounded-2xl border-2 border-white';
                empty.innerHTML = `<p class="text-sm sm:text-lg font-bold">No Students in Class ${selectedClass.name}</p><p class="text-xs sm:text-sm mt-1">Add students in Settings</p>`;
                container.appendChild(empty);
                return;
            }

            const startMs = periodStart.getTime();
            const endMs = periodEnd.getTime();

            const rankedStudents = students.map(s => {
                let filteredHistory = (s.history || []).filter(h => {
                    const ts = h.timestamp ? Number(h.timestamp) : (h.date ? new Date(h.date).getTime() : NaN);
                    if (!Number.isFinite(ts)) return false;
                    return ts >= startMs && ts <= endMs;
                });

                if (validSetId && filteredHistory.length > 0) {
                    filteredHistory = filteredHistory.filter(h => h.questionSetId === validSetId);
                }

                const correctCount = filteredHistory.filter(h => h.type === 'correct').length;
                const wrongCount = filteredHistory.filter(h => h.type === 'punishment').length;
                const pendingCount = filteredHistory.filter(h => h.status === 'pending').length;
                const score = (correctCount * 10) - (wrongCount * 5);

                return {
                    ...s,
                    className: selectedClass.name,
                    correctCount,
                    wrongCount,
                    pendingCount,
                    score
                };
            });

            // Sort by score (highest first), then correct answers, then name
            rankedStudents.sort((a, b) => (b.score - a.score) || (b.correctCount - a.correctCount) || a.name.localeCompare(b.name));

            // Crisp SVG medals for top 3
            const medalIcon = '<svg class="w-5 h-5 sm:w-9 sm:h-9 text-white drop-shadow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>';
            const gradients = [
                'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)', // Gold
                'linear-gradient(135deg, #94A3B8 0%, #64748B 100%)', // Silver
                'linear-gradient(135deg, #D97706 0%, #92400E 100%)'  // Bronze
            ];

            rankedStudents.forEach((student, idx) => {
                const rank = idx + 1;
                const isTopThree = rank <= 3;

                const card = document.createElement('div');
                card.className = `glass-effect rounded-xl sm:rounded-3xl p-2.5 sm:p-6 border-2 ${isTopThree ? 'border-yellow-200' : 'border-white'} shadow-lg hover:shadow-2xl transition-all cursor-pointer animate-float-in`;
                card.style.animationDelay = `${idx * 40}ms`;

                card.innerHTML = `
                <div class="flex items-center gap-2 sm:gap-6">
                    ${isTopThree ? `
                        <div class="relative w-9 h-9 sm:w-20 sm:h-20 rounded-lg sm:rounded-2xl flex items-center justify-center shadow-xl flex-shrink-0" style="background: ${gradients[idx]}">
                            ${medalIcon}
                            <span class="absolute -bottom-1 -right-1 w-4 h-4 sm:w-6 sm:h-6 rounded-full bg-white text-slate-800 text-[9px] sm:text-xs font-black flex items-center justify-center shadow">${rank}</span>
                        </div>
                    ` : `
                        <div class="w-9 h-9 sm:w-20 sm:h-20 rounded-lg sm:rounded-2xl gradient-primary flex items-center justify-center text-white text-sm sm:text-3xl font-black shadow-lg flex-shrink-0">
                            ${rank}
                        </div>
                    `}
                    
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center gap-2 sm:gap-3 mb-1 sm:mb-2">
                            <img src="${student.photo || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E"}" 
                                class="w-9 h-9 sm:w-16 sm:h-16 rounded-lg sm:rounded-2xl object-cover border-2 sm:border-4 border-white shadow-md flex-shrink-0">
                            <div class="min-w-0">
                                <h3 class="text-sm sm:text-2xl font-black text-slate-800 truncate leading-tight">${student.name}</h3>
                                <p class="text-[10px] sm:text-sm font-bold text-slate-500">Class ${student.className}</p>
                            </div>
                        </div>
                        
                        <div class="flex flex-wrap items-center gap-1.5 sm:gap-4 mt-1 sm:mt-4">
                            <div class="flex items-center gap-1 sm:gap-2 px-1.5 py-0.5 sm:px-4 sm:py-2 rounded-md sm:rounded-xl bg-gradient-to-r from-emerald-50 to-emerald-100 border sm:border-2 border-emerald-200">
                                <svg class="w-3 h-3 sm:w-5 sm:h-5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                                    <polyline points="20 6 9 17 4 12"></polyline>
                                </svg>
                                <span class="text-xs sm:text-lg font-black text-emerald-700">${student.correctCount}</span>
                            </div>
                            
                            <div class="flex items-center gap-1 sm:gap-2 px-1.5 py-0.5 sm:px-4 sm:py-2 rounded-md sm:rounded-xl bg-gradient-to-r from-red-50 to-red-100 border sm:border-2 border-red-200">
                                <svg class="w-3 h-3 sm:w-5 sm:h-5 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                                <span class="text-xs sm:text-lg font-black text-red-700">${student.wrongCount}</span>
                            </div>
                            
                            ${student.pendingCount > 0 ? `
                                <div class="flex items-center gap-1 sm:gap-2 px-1.5 py-0.5 sm:px-4 sm:py-2 rounded-md sm:rounded-xl bg-gradient-to-r from-orange-50 to-orange-100 border sm:border-2 border-orange-200 animate-pulse">
                                    <svg class="w-3 h-3 sm:w-5 sm:h-5 text-orange-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                                        <circle cx="12" cy="12" r="10"></circle>
                                        <polyline points="12 6 12 12 16 14"></polyline>
                                    </svg>
                                    <span class="text-xs sm:text-lg font-black text-orange-700">${student.pendingCount}</span>
                                </div>
                            ` : ''}
                        </div>
                    </div>
                    
                    <div class="text-right flex-shrink-0 pl-0.5 sm:pl-1">
                        <div class="text-[9px] sm:text-xs font-black text-slate-400 uppercase mb-0 sm:mb-1">Score</div>
                        <div class="text-xl sm:text-5xl font-black text-primary leading-none">${student.score}</div>
                    </div>
                </div>
            `;

                card.onclick = () => {
                    SoundManager.playButton();
                    this.renderProfile(student.id);
                };

                container.appendChild(card);
            });
        },

        renderClassDetail(classId) {
            this.currentClassId = classId;
            const cls = DataManager.getClasses().find(c => c.id === classId);
            if (!cls) return this.renderHome();

            this.showView('classDetail');

            // Format: "Class 1 Std" or just the class name
            const titleEl = document.getElementById('class-detail-title');
            titleEl.innerHTML = `<span class="text-slate-600 text-sm sm:text-2xl font-medium">Class</span> <span class="text-2xl sm:text-5xl">${cls.name}</span> <span class="text-sm sm:text-2xl font-medium text-slate-600">Std</span>`;

            const select = document.getElementById('select-question-set');
            const sets = DataManager.getSets();
            if (!sets.some(s => s.id === this.selectedSetId)) {
                this.selectedSetId = '';
            }
            select.innerHTML = '<option value="" disabled ' + (!this.selectedSetId ? 'selected' : '') + '>Choose a question set...</option>';
            sets.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s.id;
                opt.textContent = s.name;
                if (this.selectedSetId === s.id) opt.selected = true;
                select.appendChild(opt);
            });
            select.classList.remove('border-red-500', 'ring-4', 'ring-red-100', 'shake');
            select.onchange = (e) => {
                this.selectedSetId = e.target.value;
                select.classList.remove('border-red-500', 'ring-4', 'ring-red-100', 'shake');
            };

            const students = DataManager.getStudents(classId);
            const grid = this.dom.studentListGrid;
            grid.innerHTML = '';

            students.forEach((s, idx) => {
                const div = document.createElement('div');
                div.className = 'student-card glass-effect rounded-2xl sm:rounded-3xl p-2.5 sm:p-6 shadow-lg border-2 border-white cursor-pointer hover:shadow-2xl transition-all text-center group active:scale-95 animate-float-in';
                div.style.animationDelay = `${idx * 50}ms`;

                const src = s.photo ? s.photo : '';
                const correctCount = s.history ? s.history.filter(h => h.type === 'correct').length : 0;
                const wrongCount = s.history ? s.history.filter(h => h.type === 'punishment').length : 0;
                const pendingCount = s.history ? s.history.filter(h => h.status === 'pending').length : 0;

                div.innerHTML = `
                <div class="relative w-12 h-12 sm:w-20 sm:h-20 mx-auto mb-1.5 sm:mb-4">
                    ${src ? `<img src="${src}" class="w-full h-full object-cover rounded-xl sm:rounded-2xl border-2 sm:border-4 border-white shadow-lg group-hover:scale-110 transition-transform">` :
                        `<div class="w-full h-full bg-gradient-to-br from-slate-200 to-slate-300 rounded-xl sm:rounded-2xl flex items-center justify-center text-slate-400 group-hover:scale-110 transition-transform shadow-lg border-2 sm:border-4 border-white cursor-pointer">
                        <svg class="w-6 h-6 sm:w-10 sm:h-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <circle cx="12" cy="8" r="4"/>
                            <path d="M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/>
                        </svg>
                    </div>`}
                </div>
                <h3 class="font-black text-slate-800 text-xs sm:text-lg mb-1 sm:mb-2 truncate px-0.5 sm:px-2 group-hover:text-primary-600 transition-colors">${s.name}</h3>
                <div class="flex flex-wrap items-center justify-center gap-1 sm:gap-2 mt-1 sm:mt-3">
                    <div class="flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 sm:px-3 sm:py-1.5 bg-gradient-to-r from-emerald-50 to-emerald-100 rounded-md sm:rounded-xl border border-emerald-200">
                        <svg class="w-3 h-3 sm:w-4 sm:h-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                        <span class="text-[10px] sm:text-xs font-bold text-emerald-700">${correctCount}</span>
                    </div>
                    <div class="flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 sm:px-3 sm:py-1.5 bg-gradient-to-r from-red-50 to-red-100 rounded-md sm:rounded-xl border border-red-200">
                        <svg class="w-3 h-3 sm:w-4 sm:h-4 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                        <span class="text-[10px] sm:text-xs font-bold text-red-700">${wrongCount}</span>
                    </div>
                    ${pendingCount > 0 ? `
                        <div class="flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 sm:px-3 sm:py-1.5 bg-gradient-to-r from-orange-50 to-orange-100 rounded-md sm:rounded-xl border border-orange-200 animate-pulse">
                            <svg class="w-3 h-3 sm:w-4 sm:h-4 text-orange-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                <circle cx="12" cy="12" r="10"></circle>
                                <polyline points="12 6 12 12 16 14"></polyline>
                            </svg>
                            <span class="text-[10px] sm:text-xs font-bold text-orange-700">${pendingCount}</span>
                        </div>
                    ` : ''}
                </div>
            `;

                // Long press functionality
                let pressTimer;
                let isLongPress = false;

                const startPress = (e) => {
                    isLongPress = false;
                    pressTimer = setTimeout(() => {
                        isLongPress = true;
                        div.classList.add('scale-95');
                        // Haptic feedback if available
                        if (navigator.vibrate) navigator.vibrate(50);

                        SoundManager.playButton();
                        this.showHistory(s.id);
                    }, 500); // 500ms for long press
                };

                const cancelPress = () => {
                    clearTimeout(pressTimer);
                    div.classList.remove('scale-95');
                };

                const handleClick = () => {
                    clearTimeout(pressTimer);
                    div.classList.remove('scale-95');

                    if (!isLongPress) {
                        // Normal click - require selecting a valid question set first
                        const currentSetId = select.value || '';
                        const validSet = DataManager.getSets().find(set => set.id === currentSetId);
                        if (!currentSetId || !validSet) {
                            this.selectedSetId = '';
                            this.toast('⚠️ Please select a question set first!');
                            select.classList.add('border-red-500', 'ring-4', 'ring-red-100', 'shake');
                            select.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            select.focus();
                            setTimeout(() => select.classList.remove('shake'), 550);
                            return;
                        }
                        this.selectedSetId = currentSetId;
                        SoundManager.playButton();
                        this.startQuiz(s.id);
                    }
                };

                // Mouse events
                div.addEventListener('mousedown', startPress);
                div.addEventListener('mouseup', handleClick);
                div.addEventListener('mouseleave', cancelPress);

                // Touch events
                div.addEventListener('touchstart', startPress);
                div.addEventListener('touchend', handleClick);
                div.addEventListener('touchcancel', cancelPress);

                grid.appendChild(div);
            });
        },

        startQuiz(studentId) {
            console.log('🏁 App: Starting Quiz for Student ID:', studentId);
            this.currentStudentId = studentId;

            const student = DataManager.getStudent(studentId);
            if (!student) {
                console.error('❌ App: Student not found!', studentId);
                this.toast('Error: Student data missing!');
                return;
            }

            const qSet = DataManager.getSets().find(s => s.id === this.selectedSetId);
            if (!qSet || !Array.isArray(qSet.questions) || qSet.questions.length === 0) {
                console.warn('⚠️ App: Question set invalid or empty');
                this.toast('Selected set has no questions!');
                return;
            }

            console.log('📝 App: Using Question Set:', qSet.name);

            // show view first
            this.showView('quiz');

            // Set UI details
            if (this.dom.quiz.name) this.dom.quiz.name.innerText = student.name;
            if (this.dom.quiz.stats) this.dom.quiz.stats.innerText = `Punishments: ${student.totalPunishments || 0}`;

            const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E";
            if (this.dom.quiz.photo) {
                this.dom.quiz.photo.src = student.photo || placeholder;
                this.dom.quiz.photo.onclick = () => this.renderProfile(studentId);
            }

            // Phase Management - reset previous question & MCQ state
            this.currentQuestion = null;
            this.currentQuestionText = null;
            this.mcqAnswered = false;
            this.pendingPunishment = null;
            const quizView = document.getElementById('view-quiz');
            if (quizView) quizView.classList.remove('quiz-mcq-active');

            // Reset punishment phase
            if (this.dom.quiz.phase2) this.dom.quiz.phase2.classList.add('hidden');
            if (this.dom.quiz.phase1) this.dom.quiz.phase1.classList.remove('hidden');

            // Hide specific answer areas inside quiz and clear inline display override
            if (this.dom.quiz.mcqContainer) this.dom.quiz.mcqContainer.classList.add('hidden');
            if (this.dom.quiz.questionDisplay) {
                this.dom.quiz.questionDisplay.classList.add('hidden');
                this.dom.quiz.questionDisplay.style.display = '';
            }
            if (this.dom.quiz.questionText) this.dom.quiz.questionText.classList.add('hidden');

            // Clear and show cards container
            const container = this.dom.quiz.questionContainer;
            if (container) {
                container.innerHTML = '';
                container.classList.remove('hidden');
            } else {
                console.error('❌ App: questionContainer not found in DOM!');
            }

            // Shuffle questions first to ensure random selection each time
            const shuffledQuestions = [...qSet.questions].sort(() => Math.random() - 0.5);

            // Generate Cards with questions
            let count = parseInt(DataManager.getSettings().cardCount) || 3;
            // Limit to available questions only (no max)
            const maxCards = shuffledQuestions.length;
            if (count > maxCards) count = maxCards;

            // Get student's answered questions for this set
            if (!student.answeredQuestions) student.answeredQuestions = {};
            const answeredForSet = student.answeredQuestions[this.selectedSetId] || [];

            // Set default allowRepeat to true if undefined (for old question sets)
            // This means OFF button will show by default
            if (qSet.allowRepeat === undefined) qSet.allowRepeat = true;

            // Filter out answered questions if repeat is not allowed
            let availableQuestions = shuffledQuestions;
            if (qSet.allowRepeat === false && answeredForSet.length > 0) {
                availableQuestions = shuffledQuestions.filter(q => !answeredForSet.includes(q.text));
                // If all questions answered, reset the tracking
                if (availableQuestions.length === 0) {
                    student.answeredQuestions[this.selectedSetId] = [];
                    availableQuestions = shuffledQuestions;
                    DataManager.updateStudent(studentId, { answeredQuestions: student.answeredQuestions });
                }
            }

            // Update count based on available questions
            if (count > availableQuestions.length) count = availableQuestions.length;

            for (let i = 0; i < count; i++) {
                // Use available questions (filtered for no-repeat)
                const randomQ = availableQuestions[i % availableQuestions.length];

                const card = document.createElement('div');
                card.className = 'game-card animate-float-in';
                card.style.animationDelay = `${i * 100}ms`;

                card.innerHTML = `
                <div class="game-card-inner">
                   <div class="game-card-front flex items-center justify-center">
                       <span class="text-5xl sm:text-8xl font-black text-white opacity-90">?</span>
                   </div>
                   <div class="game-card-back flex flex-col items-center justify-center h-full p-2.5 sm:p-4 text-center gap-1 sm:gap-2">
                       <svg class="w-7 h-7 sm:w-12 sm:h-12 text-white opacity-90 mb-0.5 sm:mb-2 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                           <circle cx="12" cy="12" r="10"></circle>
                           <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
                           <line x1="12" y1="17" x2="12.01" y2="17"></line>
                       </svg>
                       <p class="text-white text-xs sm:text-base font-bold leading-snug break-words">${randomQ.text}</p>
                   </div>
                </div>
            `;

                card.dataset.questionText = randomQ.text;
                card.dataset.questionData = JSON.stringify(randomQ); // Store full question for MCQ support

                card.onclick = (e) => {
                    // Prevent if already flipped or disabled
                    if (card.classList.contains('flipped') || card.style.pointerEvents === 'none') return;

                    // Prevent bubbling
                    e.stopPropagation();

                    // Disable all cards immediately
                    const allCards = this.dom.quiz.questionContainer.querySelectorAll('.game-card');
                    allCards.forEach(c => {
                        c.style.pointerEvents = 'none';
                        if (c !== card) {
                            c.style.opacity = '0.5';
                        }
                    });

                    SoundManager.playFlip();
                    // Stop float-in animation so it cannot lock transform during mobile fixed centering
                    card.classList.remove('animate-float-in');
                    card.style.animation = 'none';
                    card.classList.add('flipped');
                    setTimeout(() => {
                        const questionData = JSON.parse(card.dataset.questionData);
                        this.revealQuestion(questionData);
                    }, 800);
                };
                this.dom.quiz.questionContainer.appendChild(card);
            }
        },

        revealQuestion(questionData) {
            // Handle various data formats safely
            let question = typeof questionData === 'string' ? { text: questionData, type: 'text' } : questionData;

            // Ensure type exists
            if (!question.type) question.type = 'text';

            this.currentQuestion = question;
            this.currentQuestionText = question.text;
            this.mcqAnswered = false;

            // Show cards area
            if (this.dom.quiz.questionContainer) this.dom.quiz.questionContainer.classList.remove('hidden');
            if (this.dom.quiz.questionText) this.dom.quiz.questionText.classList.add('hidden');

            // Get containers directly to ensure we have them
            const mcqContainer = document.getElementById('mcq-answer-container');
            const textContainer = document.getElementById('active-question-display');
            const quizView = document.getElementById('view-quiz');

            if (!mcqContainer || !textContainer) {
                console.error('Containers not found');
                return;
            }

            if (question.type === 'mcq' && question.options && question.options.length >= 2) {
                // MCQ Logic with Shuffling
                const shuffled = question.options.map((opt, idx) => ({ text: opt, originalIdx: idx }));
                shuffled.sort(() => Math.random() - 0.5);
                this.currentQuestion.shuffledCorrectIndex = shuffled.findIndex(opt => opt.originalIdx === question.correctIndex);

                const allButtons = document.querySelectorAll('.mcq-option');
                allButtons.forEach((btn, idx) => {
                    btn.classList.add('hidden');
                    btn.classList.remove('border-emerald-500', 'bg-emerald-50', 'border-red-500', 'bg-red-50'); // Reset styles
                    btn.style.pointerEvents = '';
                    btn.disabled = false;

                    if (idx < shuffled.length) {
                        const textSpan = btn.querySelector('span[class*="option-text"]');
                        if (textSpan) textSpan.textContent = shuffled[idx].text;
                        btn.classList.remove('hidden');
                    }
                });

                if (quizView) quizView.classList.add('quiz-mcq-active');
                mcqContainer.classList.remove('hidden');
                // Always clear inline display so .hidden takes effect!
                textContainer.style.display = '';
                textContainer.classList.add('hidden');
            } else {
                // Text Question Logic
                if (quizView) quizView.classList.remove('quiz-mcq-active');
                mcqContainer.classList.add('hidden');
                textContainer.style.display = '';
                textContainer.classList.remove('hidden');
            }
        },

        handleQuizCorrect(fromMCQ = false) {
            if (!this.currentQuestionText) {
                this.toast('No question selected!');
                return;
            }
            if (this.currentQuestion && this.currentQuestion.type === 'mcq' && !fromMCQ) {
                this.toast('⚠️ Please select an option first!');
                return;
            }

            SoundManager.playSuccess();
            this.toast('Correct! MashaAllah');
            DataManager.addCorrectAnswerToStudent(this.currentStudentId, this.currentQuestionText, this.selectedSetId);

            // Track answered question for no-repeat feature
            const student = DataManager.getStudent(this.currentStudentId);
            if (!student.answeredQuestions) student.answeredQuestions = {};
            if (!student.answeredQuestions[this.selectedSetId]) {
                student.answeredQuestions[this.selectedSetId] = [];
            }
            if (!student.answeredQuestions[this.selectedSetId].includes(this.currentQuestionText)) {
                student.answeredQuestions[this.selectedSetId].push(this.currentQuestionText);
                DataManager.updateStudent(this.currentStudentId, { answeredQuestions: student.answeredQuestions });
            }

            setTimeout(() => this.finishTurn(), 1500);
        },

        handleQuizWrong(fromMCQ = false) {
            if (!this.currentQuestionText) {
                this.toast('No question selected!');
                return;
            }
            if (this.currentQuestion && this.currentQuestion.type === 'mcq' && !fromMCQ) {
                this.toast('⚠️ Please select an option first!');
                return;
            }

            SoundManager.playWrong();
            this.startPunishmentPhase();
        },

        handleMCQAnswer(optionIndex) {
            if (!this.currentQuestion || this.mcqAnswered) return;

            const options = document.querySelectorAll('.mcq-option:not(.hidden)');
            const selected = options[optionIndex];
            if (!selected) return;

            // Lock options so user can't double-tap or change after choosing
            this.mcqAnswered = true;
            options.forEach(btn => {
                btn.style.pointerEvents = 'none';
                btn.disabled = true;
            });

            SoundManager.playButton();

            // Check if answer is correct (use shuffled index if available)
            const correctIdx = this.currentQuestion.shuffledCorrectIndex !== undefined ?
                this.currentQuestion.shuffledCorrectIndex : this.currentQuestion.correctIndex;
            const isCorrect = optionIndex === correctIdx;

            if (isCorrect) {
                // Correct answer - show success feedback
                selected.classList.add('border-emerald-500', 'bg-emerald-50');
                SoundManager.playSuccess();

                setTimeout(() => {
                    this.handleQuizCorrect(true);
                }, 800);
            } else {
                // Wrong answer - show error feedback and correct answer
                selected.classList.add('border-red-500', 'bg-red-50');
                const correctOption = options[correctIdx];
                if (correctOption) {
                    correctOption.classList.add('border-emerald-500', 'bg-emerald-50');
                }
                SoundManager.playWrong();

                setTimeout(() => {
                    this.handleQuizWrong(true);
                }, 1200);
            }
        },

        startPunishmentPhase() {
            // Explicitly hide question elements
            const qContainer = document.getElementById('question-cards-container');
            const qText = document.getElementById('question-text');
            const mcq = document.getElementById('mcq-answer-container');
            const inputBtns = document.getElementById('active-question-display');
            const quizView = document.getElementById('view-quiz');

            if (quizView) quizView.classList.remove('quiz-mcq-active');
            if (qContainer) qContainer.classList.add('hidden');
            if (qText) qText.classList.add('hidden');
            if (mcq) mcq.classList.add('hidden');
            if (inputBtns) {
                inputBtns.style.display = '';
                inputBtns.classList.add('hidden');
            }

            this.dom.quiz.phase1.classList.add('hidden');
            this.dom.quiz.phase2.classList.remove('hidden');

            const container = this.dom.quiz.punishmentContainer;
            container.innerHTML = '';
            // Add horizontal flex layout - NO WRAP to keep all 3 cards in one row
            container.className = 'flex flex-row justify-center items-center gap-2 sm:gap-4 md:gap-6 w-full';

            // Hide result display and action button
            const resultDisplay = document.getElementById('punishment-result-display');
            if (resultDisplay) resultDisplay.classList.add('hidden');
            this.dom.quiz.punishmentAction.classList.add('hidden');

            const count = 3;
            const punishments = DataManager.getPunishments();

            if (punishments.length === 0) {
                this.toast('No punishments configured!');
                this.finishTurn();
                return;
            }

            for (let i = 0; i < count; i++) {
                const card = document.createElement('div');
                card.className = 'game-card';
                const p = punishments[Math.floor(Math.random() * punishments.length)];

                card.innerHTML = `
                <div class="game-card-inner">
                    <div class="game-card-front" style="background:#ef4444"><svg class="w-8 h-8 sm:w-12 sm:h-12 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
                    <div class="game-card-back text-red-500 text-2xl sm:text-4xl">!</div>
                </div>
            `;
                card.onclick = () => {
                    if (card.classList.contains('flipped') || card.style.pointerEvents === 'none') return;
                    // Lock all punishment cards after first choice
                    container.querySelectorAll('.game-card').forEach(c => {
                        c.style.pointerEvents = 'none';
                        if (c !== card) c.style.opacity = '0.45';
                    });
                    SoundManager.playFlip();
                    card.classList.add('flipped');
                    setTimeout(() => {
                        this.revealPunishment(p);
                    }, 600);
                };
                container.appendChild(card);
            }
        },

        revealPunishment(p) {
            SoundManager.playPunishment();

            // Hide flip cards, show result display
            this.dom.quiz.punishmentContainer.classList.add('hidden');
            const resultDisplay = document.getElementById('punishment-result-display');
            if (resultDisplay) resultDisplay.classList.remove('hidden');

            this.dom.quiz.punishmentAction.classList.remove('hidden');

            const count = Math.floor(Math.random() * (p.max - p.min + 1)) + p.min;

            // Set punishment name
            if (this.dom.quiz.punishmentName) {
                this.dom.quiz.punishmentName.textContent = p.name;
            }
            // Fallback direct access
            const nameEl = document.getElementById('punishment-name-display');
            if (nameEl) nameEl.textContent = p.name;

            // Set punishment count
            if (this.dom.quiz.punishmentCount) {
                this.dom.quiz.punishmentCount.textContent = count;
            }
            // Fallback direct access
            const countEl = document.getElementById('punishment-count-display');
            if (countEl) countEl.textContent = count;

            this.pendingPunishment = { name: p.name, count };
        },

        finishTurn() {
            if (this.pendingPunishment) {
                DataManager.addPunishmentToStudent(
                    this.currentStudentId,
                    this.pendingPunishment.name,
                    this.pendingPunishment.count,
                    this.currentQuestionText,
                    this.selectedSetId
                );
                this.pendingPunishment = null;
            }
            this.renderClassDetail(this.currentClassId);
        },

        confirmExitQuiz() {
            this.showConfirm({
                title: 'Exit Quiz?',
                message: 'Are you sure you want to exit this quiz session?',
                confirmText: 'Yes, Exit',
                confirmColor: 'gradient-danger',
                icon: 'warning',
                onConfirm: () => {
                    SoundManager.playButton();
                    this.renderClassDetail(this.currentClassId);
                }
            });
        },

        renderProfile(studentId) {
            const s = DataManager.getStudent(studentId);
            this.showView('profile');
            document.getElementById('profile-name').innerText = s.name;

            const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E";
            document.getElementById('profile-photo').src = s.photo || placeholder;

            document.getElementById('profile-total-punishments').innerText = s.totalPunishments;

            const container = document.getElementById('profile-history-list');
            container.innerHTML = '';
            container.className = 'space-y-6';

            // 1. Pending Section
            const pending = s.history.filter(h => h.status === 'pending');
            if (pending.length > 0) {
                const pendingSection = document.createElement('div');
                pendingSection.innerHTML = `
                <h3 class="text-sm sm:text-lg font-bold text-slate-800 mb-2 sm:mb-3 flex items-center gap-2">
                    <span class="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span> Pending Punishments
                </h3>
            `;
                const pendingList = document.createElement('ul');
                pendingList.className = 'space-y-2.5 sm:space-y-4';

                pending.forEach(h => {
                    const li = document.createElement('li');
                    li.className = 'bg-red-50/50 p-3 sm:p-4 rounded-xl border border-red-100 flex flex-col gap-2 sm:gap-3 shadow-sm';
                    li.innerHTML = `
                    <div class="flex justify-between items-start gap-2">
                        <h4 class="font-bold text-slate-800 text-sm sm:text-lg break-words min-w-0">${h.name}</h4>
                        <div class="bg-white text-red-600 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-lg font-bold text-base sm:text-xl border border-red-100 shadow-sm flex-shrink-0">
                            ${h.count}
                        </div>
                    </div>
                    <div class="bg-white/80 p-2 rounded border border-red-100/50 text-xs sm:text-sm text-slate-600 italic break-words">
                        "${h.question || 'No question recorded'}"
                    </div>
                    <button class="w-full py-2 sm:py-3 text-xs sm:text-base bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg shadow-md active:scale-95 transition-all flex items-center justify-center gap-1.5 sm:gap-2" onclick="App.completePunishment('${s.id}', '${h.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>
                        Mark as Done
                    </button>
                    <div class="text-[10px] sm:text-xs text-slate-400 text-center">${new Date(h.date).toLocaleDateString()}</div>
                `;
                    pendingList.appendChild(li);
                });
                pendingSection.appendChild(pendingList);
                container.appendChild(pendingSection);
            }

            // 2. Activity Log Section
            const logSection = document.createElement('div');
            logSection.innerHTML = `<h3 class="text-sm sm:text-lg font-bold text-slate-800 mb-2 sm:mb-3">Activity Log</h3>`;
            const logList = document.createElement('ul');
            logList.className = 'space-y-2 sm:space-y-3';

            s.history.forEach((h, idx) => {
                const type = h.type || 'punishment';
                const isCorrect = type === 'correct';
                const isPending = h.status === 'pending';
                const num = s.history.length - idx;

                const li = document.createElement('li');

                let borderClass = 'border-slate-100';
                let bgClass = 'bg-white';

                if (isCorrect) {
                    borderClass = 'border-emerald-100';
                    bgClass = 'bg-emerald-50/30';
                } else if (isPending) {
                    borderClass = 'border-orange-100'; // distinct from pending action card
                    bgClass = 'bg-orange-50/10';
                }

                li.className = `${bgClass} p-4 rounded-xl border ${borderClass} flex flex-col gap-2`;

                let statusBadge = '';
                if (isCorrect) {
                    statusBadge = `<span class="bg-emerald-100 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded text-xs font-bold uppercase">Safe</span>`;
                } else if (isPending) {
                    statusBadge = `<span class="bg-orange-100 text-orange-700 border border-orange-200 px-2 py-0.5 rounded text-xs font-bold uppercase">Pending</span>`;
                } else {
                    statusBadge = `<span class="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded text-xs font-bold uppercase">Done</span>`;
                }

                li.innerHTML = `
                <div class="flex justify-between items-start">
                    <div class="flex gap-2 items-center">
                        <span class="text-xs font-bold text-slate-300">#${num}</span>
                        <h4 class="font-bold text-slate-700">${h.name}</h4>
                    </div>
                    ${statusBadge}
                </div>
                ${!isCorrect ?
                        `<div class="flex justify-end mb-1"><span class="text-xs font-bold mr-1">Count:</span> <span class="font-mono font-bold ${isPending ? 'text-red-500' : 'text-slate-600'}">${h.count}</span></div>`
                        : ''
                    }
                <div class="text-sm text-slate-500 italic pl-2 border-l-2 ${isCorrect ? 'border-emerald-200' : 'border-slate-200'}">
                    "${h.question || 'No question recorded'}"
                </div>
                <div class="text-xs text-slate-300 text-right mt-1">${new Date(h.date).toLocaleDateString()}</div>
           `;
                logList.appendChild(li);
            });

            logSection.appendChild(logList);
            container.appendChild(logSection);
        },

        completePunishment(studentId, historyId) {
            // Store for confirmation
            this.pendingCompletion = { studentId, historyId };

            // Get punishment details for display
            const student = DataManager.getStudent(studentId);
            const punishment = student.history.find(h => h.id === historyId);

            // Show modal with punishment name
            document.getElementById('confirm-punishment-name').textContent = `${punishment.name} (${punishment.count} times)`;
            document.getElementById('confirm-modal').classList.remove('hidden');
        },

        closeConfirmModal() {
            document.getElementById('confirm-modal').classList.add('hidden');
            this.pendingCompletion = null;
        },

        confirmCompletePunishment() {
            if (this.pendingCompletion) {
                DataManager.markPunishmentComplete(this.pendingCompletion.studentId, this.pendingCompletion.historyId);
                this.closeConfirmModal();
                this.toast('✅ Punishment Completed! Great job!');
                this.renderProfile(this.pendingCompletion.studentId);
            }
        },

        showGlobalHistory() {
            console.log('📜 App: Showing Global History (Activity)');
            // Get all students from all classes
            const classes = DataManager.getClasses();
            const allStudents = [];

            classes.forEach(cls => {
                const students = DataManager.getStudents(cls.id);
                students.forEach(s => {
                    allStudents.push({ ...s, className: cls.name });
                });
            });

            if (allStudents.length === 0) {
                this.toast('No students found. Add students first!');
                return;
            }

            // Show modal
            this.historyStudentId = null;
            const modal = document.getElementById('modal-student-history');
            modal.classList.remove('hidden');

            const titleEl = document.getElementById('history-modal-title');
            titleEl.textContent = 'Select Student for Activity';

            // Hide date filters initially
            const filterSection = document.getElementById('history-filter-start').parentElement.parentElement;
            filterSection.classList.add('hidden');

            const listContainer = document.getElementById('admin-history-list');
            listContainer.innerHTML = '';

            // Create student selection grid
            const selectionGrid = document.createElement('div');
            selectionGrid.className = 'grid grid-cols-3 sm:grid-cols-3 gap-2 sm:gap-4 p-1 sm:p-2 overflow-y-auto max-h-[60vh] custom-scrollbar';

            allStudents.forEach((student, idx) => {
                const card = document.createElement('div');
                card.className = 'glass-effect rounded-xl sm:rounded-2xl p-2 sm:p-4 border-2 border-white shadow-md hover:shadow-xl cursor-pointer transition-all text-center group active:scale-95 animate-float-in';
                card.style.animationDelay = `${idx * 20}ms`;

                const pendingCount = (student.history || []).filter(h => h.status === 'pending').length;

                card.innerHTML = `
                <div class="relative w-11 h-11 sm:w-16 sm:h-16 mx-auto mb-1.5 sm:mb-3">
                    <img src="${student.photo || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E"}" 
                        class="w-full h-full rounded-lg sm:rounded-xl object-cover border-2 border-white group-hover:scale-110 transition-transform shadow-md">
                    ${pendingCount > 0 ? `
                        <div class="absolute -top-1 -right-1 w-4 h-4 sm:w-5 sm:h-5 rounded-full gradient-danger flex items-center justify-center text-white text-[9px] sm:text-[10px] font-black shadow-lg">
                            ${pendingCount}
                        </div>
                    ` : ''}
                </div>
                <h3 class="font-bold text-slate-800 text-[11px] sm:text-sm mb-0.5 sm:mb-1 truncate group-hover:text-primary-600 transition-colors">${student.name}</h3>
                <p class="text-[9px] sm:text-[10px] text-slate-500 font-bold uppercase tracking-wider">Class ${student.className}</p>
            `;

                card.onclick = () => {
                    SoundManager.playButton();
                    this.showHistory(student.id);
                };

                selectionGrid.appendChild(card);
            });

            listContainer.appendChild(selectionGrid);
        },

        showHistory(studentId) {
            this.historyStudentId = studentId;
            document.getElementById('modal-student-history').classList.remove('hidden');

            // Show date filters
            const filterSection = document.getElementById('history-filter-start').parentElement.parentElement;
            filterSection.classList.remove('hidden');

            document.getElementById('history-filter-start').value = '';
            document.getElementById('history-filter-end').value = '';
            this.filterHistory();
        },

        renderAdmin() {
            this.showView('admin');
            this.renderAdminClassList();
            this.renderAdminSetList();
            this.renderAdminPunishmentList();
            this.renderAdminClassOptions();
        },

        handleAdminAddClass() {
            const input = document.getElementById('input-class-name');
            if (!input.value) return;
            DataManager.addClass(input.value);
            input.value = '';
            this.renderAdminClassList();
            this.renderAdminClassOptions();
        },

        renderAdminClassList() {
            const ul = this.dom.admin.classList;
            ul.innerHTML = '';
            DataManager.getClasses().forEach(c => {
                const li = document.createElement('li');
                li.className = 'flex justify-between items-center gap-2 sm:gap-3 bg-white p-2.5 sm:p-5 rounded-xl sm:rounded-2xl border-2 border-slate-100 shadow-sm hover:border-primary-100 transition-all group';
                li.innerHTML = `
                <div class="flex-1 min-w-0">
                    <span id="class-name-${c.id}" class="font-black text-slate-700 text-sm sm:text-lg truncate block">${c.name}</span>
                    <input id="edit-class-${c.id}" type="number" class="hidden w-full p-1.5 sm:p-2 border-2 border-primary-400 rounded-lg font-bold text-sm sm:text-base text-slate-700" value="${c.name}">
                </div>
                <div class="flex gap-1.5 sm:gap-2 flex-shrink-0">
                    <button id="btn-edit-class-${c.id}" class="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-slate-100 text-slate-500 hover:bg-primary-50 hover:text-primary-600 transition-all" onclick="App.editClassInline('${c.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4L18.5 2.5z"></path></svg>
                    </button>
                    <button id="btn-save-class-${c.id}" class="hidden p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-emerald-500 text-white hover:bg-emerald-600 shadow-lg transition-all" onclick="App.saveClassInline('${c.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </button>
                    <button class="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-slate-100 text-slate-400 hover:bg-red-50 hover:text-red-500 transition-all" onclick="App.deleteClass('${c.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    </button>
                </div>
            `;
                ul.appendChild(li);
            });
        },

        editClassInline(id) {
            document.getElementById(`class-name-${id}`).classList.add('hidden');
            document.getElementById(`edit-class-${id}`).classList.remove('hidden');
            document.getElementById(`btn-edit-class-${id}`).classList.add('hidden');
            document.getElementById(`btn-save-class-${id}`).classList.remove('hidden');
            document.getElementById(`edit-class-${id}`).focus();
        },

        saveClassInline(id) {
            const input = document.getElementById(`edit-class-${id}`);
            const newName = input.value;
            if (!newName) return;
            DataManager.updateClass(id, newName);
            this.renderAdminClassList();
            this.renderAdminClassOptions();
            this.renderHome();
            this.toast('Class Updated');
        },

        deleteClass(id) {
            const cls = DataManager.getClasses().find(c => c.id === id);
            this.confirmDelete('Class', cls.name, () => {
                DataManager.deleteClass(id);
                this.renderAdminClassList();
                this.renderAdminClassOptions();
                this.renderHome();
                this.toast('Class Deleted');
            });
        },

        renderAdminClassOptions() {
            const select = this.dom.admin.classSelect;
            const currentVal = select.value;
            select.innerHTML = '';
            const classes = DataManager.getClasses();
            classes.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.id;
                opt.textContent = c.name;
                select.appendChild(opt);
            });
            if (currentVal && classes.find(c => c.id === currentVal)) {
                select.value = currentVal;
            } else if (classes.length > 0) {
                select.value = classes[0].id;
            }

            this.renderAdminStudentList();
        },

        handleAdminAddStudent() {
            const nameInput = document.getElementById('input-student-name');
            const classSelect = document.getElementById('admin-select-class');
            const photoInput = document.getElementById('input-student-photo');

            if (!nameInput.value || !classSelect.value) {
                this.toast('Please select a class and enter a name');
                return;
            }

            let photoReader = new FileReader();
            let photoData = null;

            const save = () => {
                DataManager.addStudent(classSelect.value, nameInput.value, photoData);
                nameInput.value = '';
                photoInput.value = '';
                document.getElementById('file-name-display').textContent = 'No file chosen';
                this.renderAdminStudentList();
                this.toast('Student Added');
            };

            if (photoInput.files && photoInput.files[0]) {
                photoReader.onload = (e) => {
                    photoData = e.target.result;
                    save();
                };
                photoReader.readAsDataURL(photoInput.files[0]);
            } else {
                save();
            }
        },

        renderAdminStudentList() {
            const ul = this.dom.admin.studentList;
            ul.innerHTML = '';
            const classId = this.dom.admin.classSelect.value;
            if (!classId) return;

            DataManager.getStudents(classId).forEach(s => {
                const li = document.createElement('li');
                li.className = 'flex justify-between items-center gap-2 sm:gap-3 bg-white p-2 sm:p-4 rounded-xl sm:rounded-2xl border-2 border-slate-50 shadow-sm hover:border-primary-100 transition-all group mb-1.5 sm:mb-2';
                li.innerHTML = `
                <div class="flex items-center gap-2.5 sm:gap-4 flex-1 min-w-0 cursor-pointer" onclick="App.showHistory('${s.id}')">
                    <img src="${s.photo || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E"}" 
                         class="w-9 h-9 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl object-cover bg-slate-50 border-2 border-white shadow-sm group-hover:scale-105 transition-transform flex-shrink-0">
                    <span class="font-black text-slate-700 text-sm sm:text-lg truncate group-hover:text-primary-600 transition-colors">${s.name}</span>
                </div>
                <div class="flex gap-1 sm:gap-2 flex-shrink-0">
                    <button class="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-slate-50 text-slate-400 hover:bg-primary-50 hover:text-primary-600 transition-all" onclick="event.stopPropagation(); App.editStudent('${s.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4L18.5 2.5z"></path></svg>
                    </button>
                    <button class="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-slate-50 text-slate-300 hover:bg-red-50 hover:text-red-500 transition-all" onclick="event.stopPropagation(); App.deleteStudent('${s.id}')">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    </button>
                </div>
            `;
                ul.appendChild(li);
            });
        },

        editStudent(id) {
            const s = DataManager.getStudent(id);
            if (!s) return;
            this.editingStudentId = id;

            const modal = document.getElementById('modal-edit-student');
            const nameInput = document.getElementById('input-edit-student-name');
            const classSelect = document.getElementById('select-edit-student-class');
            const photoPreview = document.getElementById('edit-student-photo-preview');

            nameInput.value = s.name;
            photoPreview.src = s.photo || "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' stroke='%23cbd5e1' fill='none' stroke-width='2'%3E%3Crect width='24' height='24' fill='%23f1f5f9'/%3E%3Ccircle cx='12' cy='8' r='4'/%3E%3Cpath d='M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2'/%3E%3C/svg%3E";

            // Populate class select
            classSelect.innerHTML = '';
            DataManager.getClasses().forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.id;
                opt.textContent = 'Class ' + c.name;
                classSelect.appendChild(opt);
            });
            classSelect.value = s.classId;

            this.editPhotoData = s.photo;
            modal.classList.remove('hidden');
        },

        handleEditPhotoPreview(e) {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (event) => {
                this.editPhotoData = event.target.result;
                document.getElementById('edit-student-photo-preview').src = this.editPhotoData;
            };
            reader.readAsDataURL(file);
        },

        saveUpdatedStudent() {
            const name = document.getElementById('input-edit-student-name').value;
            const classId = document.getElementById('select-edit-student-class').value;

            if (!name) {
                this.toast('Name cannot be empty');
                return;
            }

            DataManager.updateStudent(this.editingStudentId, {
                name: name,
                classId: classId,
                photo: this.editPhotoData
            });

            this.closeEditStudentModal();
            this.renderAdminStudentList();
            this.renderHome();
            this.toast('Student Updated Successfully');
        },

        closeEditStudentModal() {
            document.getElementById('modal-edit-student').classList.add('hidden');
            this.editingStudentId = null;
            this.editPhotoData = null;
        },

        deleteStudent(id) {
            const s = DataManager.getStudent(id);
            if (!s) return;
            this.confirmDelete('Student', s.name, () => {
                DataManager.deleteStudent(id);
                this.renderAdminStudentList();
                this.renderHome();
                this.toast('Student Deleted');
            });
        },
        filterHistoryToday() {
            const today = new Date().toISOString().split('T')[0];
            document.getElementById('history-filter-start').value = today;
            document.getElementById('history-filter-end').value = today;
            this.filterHistory();
        },

        filterHistory() {
            if (!this.historyStudentId) return;
            const s = DataManager.getStudent(this.historyStudentId);

            // Set title with "Change" button
            document.getElementById('history-modal-title').innerHTML = `
                <div class="flex items-center gap-3">
                    <button onclick="App.showGlobalHistory()" class="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:bg-white hover:text-primary-600 transition-all shadow-sm">
                        <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="15 18 9 12 15 6"></polyline></svg>
                    </button>
                    <span>${s.name}'s Activity</span>
                </div>
            `;

            const start = document.getElementById('history-filter-start').valueAsDate;
            const end = document.getElementById('history-filter-end').valueAsDate;
            if (end) end.setHours(23, 59, 59, 999);

            const listContainer = document.getElementById('admin-history-list');
            listContainer.innerHTML = '';

            let displayHistory = s.history.map((item, index) => ({ ...item, originalIndex: s.history.length - index }));

            if (start) displayHistory = displayHistory.filter(h => new Date(h.date) >= start);
            if (end) displayHistory = displayHistory.filter(h => new Date(h.date) <= end);

            // Calculate statistics
            const correctCount = displayHistory.filter(h => h.type === 'correct').length;
            const punishmentCount = displayHistory.filter(h => h.type === 'punishment').length;
            const pendingCount = displayHistory.filter(h => h.status === 'pending').length;
            const completedCount = punishmentCount - pendingCount;

            // Show statistics summary
            const statsDiv = document.createElement('div');
            statsDiv.className = 'grid grid-cols-2 gap-2 sm:gap-3 mb-3 sm:mb-6';
            statsDiv.innerHTML = `
            <div class="glass-effect p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 border-emerald-100">
                <div class="flex items-center gap-1.5 sm:gap-2 mb-1 sm:mb-2">
                    <div class="w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg gradient-success flex items-center justify-center">
                        <svg class="w-3.5 h-3.5 sm:w-5 sm:h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                    </div>
                    <span class="text-[10px] sm:text-xs font-black text-slate-400 uppercase">Correct</span>
                </div>
                <div class="text-xl sm:text-3xl font-black text-emerald-600">${correctCount}</div>
            </div>
            <div class="glass-effect p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 border-red-100">
                <div class="flex items-center gap-1.5 sm:gap-2 mb-1 sm:mb-2">
                    <div class="w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg gradient-danger flex items-center justify-center">
                        <svg class="w-3.5 h-3.5 sm:w-5 sm:h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2.5">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </div>
                    <span class="text-[10px] sm:text-xs font-black text-slate-400 uppercase">Wrong</span>
                </div>
                <div class="text-xl sm:text-3xl font-black text-red-600">${punishmentCount}</div>
            </div>
            <div class="glass-effect p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 border-orange-100">
                <div class="text-[10px] sm:text-xs font-black text-slate-400 uppercase mb-0.5 sm:mb-1">Pending</div>
                <div class="text-lg sm:text-2xl font-black text-orange-600">${pendingCount}</div>
            </div>
            <div class="glass-effect p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border-2 border-slate-200">
                <div class="text-[10px] sm:text-xs font-black text-slate-400 uppercase mb-0.5 sm:mb-1">Completed</div>
                <div class="text-lg sm:text-2xl font-black text-slate-600">${completedCount}</div>
            </div>
        `;
            listContainer.appendChild(statsDiv);

            if (displayHistory.length === 0) {
                listContainer.innerHTML += '<p class="text-center text-slate-400 py-8 font-medium">No records found.</p>';
                return;
            }

            // Display history items
            displayHistory.forEach(h => {
                const type = h.type || 'punishment';
                const isCorrect = type === 'correct';
                const isPending = h.status === 'pending';

                const div = document.createElement('div');

                if (isCorrect) {
                    // Green styling for correct answers
                    div.className = 'p-2.5 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-r from-emerald-50 to-emerald-100/50 border-2 border-emerald-200 hover:border-emerald-300 transition-all shadow-sm';
                    div.innerHTML = `
                    <div class="flex items-start gap-2.5 sm:gap-4">
                        <div class="w-8 h-8 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl gradient-success flex items-center justify-center flex-shrink-0 shadow-md">
                            <svg class="w-4 h-4 sm:w-7 sm:h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="3">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                                <span class="bg-emerald-600 text-white text-[10px] sm:text-xs font-black px-1.5 py-0.5 sm:px-2 sm:py-1 rounded">#${h.originalIndex}</span>
                                <span class="font-black text-emerald-800 text-sm sm:text-lg break-words">${h.name}</span>
                            </div>
                            <div class="bg-white/80 p-2 sm:p-3 rounded-lg sm:rounded-xl border border-emerald-200 text-xs sm:text-sm text-slate-700 mb-1.5 sm:mb-2 break-words">
                                <span class="font-bold text-[10px] sm:text-xs text-emerald-600 uppercase block mb-0.5 sm:mb-1">Question</span>
                                ${h.question || 'No question recorded'}
                            </div>
                            <div class="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                                <span class="text-[10px] sm:text-xs text-emerald-600 font-bold uppercase tracking-wider">✓ Correct Answer</span>
                                <span class="text-[10px] sm:text-xs text-slate-400">${new Date(h.date).toLocaleString()}</span>
                            </div>
                        </div>
                    </div>
                `;
                } else {
                    // Red/Orange styling for punishments
                    const punishmentColor = isPending ? 'orange' : 'slate';
                    div.className = `p-2.5 sm:p-5 rounded-xl sm:rounded-2xl bg-gradient-to-r from-${punishmentColor}-50 to-${punishmentColor}-100/30 border-2 border-${punishmentColor}-200 hover:border-${punishmentColor}-300 transition-all shadow-sm`;
                    div.innerHTML = `
                    <div class="flex items-start gap-2.5 sm:gap-4">
                        <div class="w-8 h-8 sm:w-12 sm:h-12 rounded-lg sm:rounded-xl ${isPending ? 'gradient-danger' : 'bg-slate-400'} flex items-center justify-center flex-shrink-0 shadow-md">
                            <svg class="w-4 h-4 sm:w-7 sm:h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="3">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="flex flex-wrap items-start justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                                <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                                    <span class="bg-slate-600 text-white text-[10px] sm:text-xs font-black px-1.5 py-0.5 sm:px-2 sm:py-1 rounded">#${h.originalIndex}</span>
                                    <span class="font-black text-slate-800 text-sm sm:text-lg break-words">${h.name}</span>
                                </div>
                                <div class="text-right flex-shrink-0">
                                    <div class="text-[9px] sm:text-xs font-bold text-slate-400 uppercase">Count</div>
                                    <div class="text-base sm:text-2xl font-black ${isPending ? 'text-red-500' : 'text-slate-600'} leading-none">${h.count}</div>
                                </div>
                            </div>
                            <div class="bg-white/80 p-2 sm:p-3 rounded-lg sm:rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-700 mb-1.5 sm:mb-2 break-words">
                                <span class="font-bold text-[10px] sm:text-xs text-slate-400 uppercase block mb-0.5 sm:mb-1">Question</span>
                                ${h.question || 'No question recorded'}
                            </div>
                            <div class="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                                <span class="text-[10px] sm:text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1 ${isPending ? 'text-orange-600' : 'text-slate-500'}">
                                    ${isPending
                                        ? '<svg class="w-3 h-3 sm:w-3.5 sm:h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> Pending'
                                        : '<svg class="w-3 h-3 sm:w-3.5 sm:h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> Completed'}
                                </span>
                                <div class="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                    ${isPending ? `
                                        <button onclick="App.completePunishment('${this.historyStudentId}', '${h.id}')" 
                                            class="px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl gradient-success text-white font-bold text-[11px] sm:text-xs hover:shadow-lg active:scale-95 transition-all flex items-center gap-1 sm:gap-2">
                                            <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="3">
                                                <polyline points="20 6 9 17 4 12"></polyline>
                                            </svg>
                                            Mark Done
                                        </button>
                                    ` : ''}
                                    <span class="text-[10px] sm:text-xs text-slate-400">${new Date(h.date).toLocaleString()}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
                }
                listContainer.appendChild(div);
            });
        },

        handleAdminAddSet() {
            const input = document.getElementById('input-set-name');
            if (!input.value) return;
            DataManager.addSet(input.value);
            input.value = '';
            this.renderAdminSetList();
        },

        renderAdminSetList() {
            const ul = this.dom.admin.setList;
            ul.innerHTML = '';
            DataManager.getSets().forEach(s => {
                const li = document.createElement('li');
                li.className = 'flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 sm:gap-3 bg-slate-50 p-2.5 sm:p-4 rounded-xl border border-slate-100';

                // Ensure allowRepeat has a proper boolean value (default to true for OFF button)
                if (s.allowRepeat === undefined || s.allowRepeat === null) {
                    s.allowRepeat = true;
                }

                // Button shows ACTION, not current state
                // If repeat is ON, show OFF button (to turn it off)
                // If repeat is OFF, show ON button (to turn it on)
                const isRepeatOn = (s.allowRepeat === true);
                const buttonClass = isRepeatOn
                    ? 'px-4 py-2 bg-white text-slate-700 border-2 border-slate-300'  // Currently ON, show OFF
                    : 'px-4 py-2 bg-gradient-to-r from-green-500 to-emerald-600 text-white border-2 border-green-600'; // Currently OFF, show ON
                const buttonText = isRepeatOn ? '🎯 OFF' : '🔁 ON';  // Reversed!
                const repeatTooltip = isRepeatOn
                    ? 'Click to turn OFF - students must answer all questions first'
                    : 'Click to turn ON - allow repeated questions';

                li.innerHTML = `
                <span class="font-bold text-sm sm:text-base break-words min-w-0">${s.name} <span class="text-slate-400 text-xs sm:text-sm font-medium">(${s.questions.length})</span></span> 
                <div class="flex flex-wrap gap-1.5 sm:gap-2 items-center">
                    <div class="flex gap-1 bg-slate-100 p-0.5 sm:p-1 rounded-lg">
                        <button 
                            class="px-2 sm:px-3 py-1 sm:py-1.5 rounded-md text-[10px] sm:text-xs font-black transition-all inline-flex items-center gap-1 ${isRepeatOn
                        ? 'bg-gradient-to-r from-green-500 to-emerald-600 text-white shadow-md'
                        : 'bg-white text-slate-500'
                    }" 
                            onclick="App.setRepeatState('${s.id}', true)" 
                            title="Turn ON - allow repeated questions">
                            <svg class="w-3 h-3 sm:w-3.5 sm:h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                            ON
                        </button>
                        <button 
                            class="px-2 sm:px-3 py-1 sm:py-1.5 rounded-md text-[10px] sm:text-xs font-black transition-all inline-flex items-center gap-1 ${!isRepeatOn
                        ? 'bg-gradient-to-r from-red-500 to-rose-600 text-white shadow-md'
                        : 'bg-white text-slate-500'
                    }" 
                            onclick="App.setRepeatState('${s.id}', false)" 
                            title="Turn OFF - no repeats until all answered">
                            <svg class="w-3 h-3 sm:w-3.5 sm:h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                            OFF
                        </button>
                    </div>
                    <button class="px-2.5 sm:px-3 py-1 sm:py-1.5 bg-white border border-slate-200 rounded-lg text-xs sm:text-sm font-semibold hover:border-primary" onclick="App.editSet('${s.id}')">Edit</button> 
                    <button class="px-2.5 sm:px-3 py-1 sm:py-1.5 bg-red-100 text-red-600 rounded-lg text-xs sm:text-sm font-semibold hover:bg-red-200" onclick="App.deleteSet('${s.id}')">Del</button>
                </div>
            `;
                ul.appendChild(li);
            });
        },

        toggleSetRepeat(id) {
            const sets = DataManager.getSets();
            const set = sets.find(s => s.id === id);
            if (!set) return;

            // If undefined, default to true first (OFF button shows)
            if (set.allowRepeat === undefined || set.allowRepeat === null) {
                set.allowRepeat = true;
            }

            // Toggle the value
            const newState = !set.allowRepeat;
            DataManager.saveSetRepeat(id, newState);

            const message = newState
                ? '🔁 Repeat ON - Questions can repeat'
                : '🎯 Repeat OFF - No repeats until all answered';
            this.toast(message);
            this.renderAdminSetList();
        },

        setRepeatState(id, state) {
            DataManager.saveSetRepeat(id, state);

            const message = state
                ? '🔁 Repeat ON - Questions can repeat'
                : '🎯 Repeat OFF - No repeats until all answered';
            this.toast(message);
            this.renderAdminSetList();
        },

        deleteSet(id) {
            if (confirm('Delete Set?')) DataManager.deleteSet(id);
            this.renderAdminSetList();
            if (this.editingSetId === id) this.dom.admin.questionsEditor.classList.add('hidden');
        },

        editSet(id) {
            this.editingSetId = id;
            const set = DataManager.getSets().find(s => s.id === id);
            this.showView('setEditor');
            document.getElementById('editor-set-name').innerText = 'Editing: ' + set.name;
            this.renderAdminQuestionList();
        },

        handleAdminAddQuestion() {
            const input = document.getElementById('input-question-text');
            if (!input.value.trim()) {
                this.toast('Please enter a question');
                return;
            }

            const set = DataManager.getSets().find(s => s.id === this.editingSetId);
            if (!set) return;

            const questionType = document.querySelector('input[name="question-type"]:checked').value;

            let q;
            if (questionType === 'mcq') {
                const rawOptions = [
                    document.getElementById('option-0').value.trim(),
                    document.getElementById('option-1').value.trim(),
                    document.getElementById('option-2').value.trim(),
                    document.getElementById('option-3').value.trim()
                ];
                const nonEmptyEntries = rawOptions
                    .map((text, origIdx) => ({ text, origIdx }))
                    .filter(item => item.text);

                if (nonEmptyEntries.length < 2) {
                    this.toast('Please fill at least 2 options');
                    return;
                }

                const correctOption = document.querySelector('input[name="correct-option"]:checked');
                if (!correctOption) {
                    this.toast('Please select the correct answer option!');
                    return;
                }

                const selectedOrigIdx = parseInt(correctOption.value);
                const mappedCorrectIndex = nonEmptyEntries.findIndex(item => item.origIdx === selectedOrigIdx);
                if (mappedCorrectIndex === -1) {
                    this.toast('Correct answer must be one of the filled options!');
                    return;
                }

                q = {
                    text: input.value.trim(),
                    type: 'mcq',
                    options: nonEmptyEntries.map(item => item.text),
                    correctIndex: mappedCorrectIndex
                };
            } else {
                q = {
                    text: input.value.trim(),
                    type: 'text'
                };
            }

            if (this.editingQuestionIndex !== null && this.editingQuestionIndex !== undefined) {
                // Update existing question
                set.questions[this.editingQuestionIndex] = q;
                this.editingQuestionIndex = null;
                document.getElementById('btn-add-question-text').textContent = 'Add Question';
                document.getElementById('btn-cancel-edit-question').classList.add('hidden');
                this.toast('Question updated');
            } else {
                // Add new question
                set.questions.push(q);
                this.toast('Question added');
            }

            DataManager.updateSet(set.id, set.questions);

            // Reset form
            input.value = '';
            for (let i = 0; i < 4; i++) {
                document.getElementById(`option-${i}`).value = '';
            }
            document.querySelectorAll('input[name="correct-option"]').forEach(r => r.checked = false);
            document.querySelector('input[name="question-type"][value="text"]').click();

            this.renderAdminQuestionList();
            this.renderAdminSetList();
        },

        editQuestion(idx) {
            const set = DataManager.getSets().find(s => s.id === this.editingSetId);
            if (!set || !set.questions[idx]) return;

            const q = set.questions[idx];
            this.editingQuestionIndex = idx;

            document.getElementById('btn-add-question-text').textContent = 'Update Question';
            document.getElementById('btn-cancel-edit-question').classList.remove('hidden');
            document.getElementById('input-question-text').value = q.text;

            if (q.type === 'mcq') {
                document.querySelector('input[name="question-type"][value="mcq"]').click();
                // Populate options
                for (let i = 0; i < 4; i++) {
                    const input = document.getElementById(`option-${i}`);
                    if (q.options[i]) input.value = q.options[i];
                    else input.value = '';
                }
                // Select correct answer
                const radio = document.querySelector(`input[name="correct-option"][value="${q.correctIndex}"]`);
                if (radio) radio.checked = true;
            } else {
                document.querySelector('input[name="question-type"][value="text"]').click();
            }

            // Scroll to editor input
            const input = document.getElementById('input-question-text');
            if (input) input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        },

        renderAdminQuestionList() {
            const ul = this.dom.admin.questionList;
            ul.innerHTML = '';
            const set = DataManager.getSets().find(s => s.id === this.editingSetId);
            if (!set) return;

            // Update Count Badge
            const badgeEl = this.dom.admin.questionCountBadge;
            if (badgeEl) {
                badgeEl.textContent = `${set.questions.length} Items`;
            }

            set.questions.forEach((q, idx) => {
                const li = document.createElement('li');
                const isMCQ = q.type === 'mcq';
                li.className = 'flex justify-between items-center gap-1.5 sm:gap-3 bg-white p-2 sm:p-3 rounded-lg sm:rounded-xl border-2 border-slate-100 hover:border-slate-200 transition-all';

                const badge = isMCQ ?
                    '<span class="px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-md sm:rounded-lg text-[9px] sm:text-xs font-black bg-gradient-to-r from-purple-500 to-pink-500 text-white flex-shrink-0 inline-flex items-center gap-1"><svg class="w-2.5 h-2.5 sm:w-3 sm:h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>MCQ</span>' :
                    '<span class="px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-md sm:rounded-lg text-[9px] sm:text-xs font-black bg-slate-200 text-slate-600 flex-shrink-0 inline-flex items-center gap-1"><svg class="w-2.5 h-2.5 sm:w-3 sm:h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>TEXT</span>';

                li.innerHTML = `
                ${badge}
                <span class="text-xs sm:text-sm font-medium text-slate-700 truncate flex-1 min-w-0">${q.text}</span>
                <div class="flex gap-0.5 sm:gap-2 flex-shrink-0">
                    <button class="p-1 sm:p-1.5 rounded-lg text-blue-400 hover:bg-blue-50 hover:text-blue-600 font-bold transition-all" onclick="App.editQuestion(${idx})">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4L18.5 2.5z"></path></svg>
                    </button>
                    <button class="p-1 sm:p-1.5 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600 font-bold transition-all" onclick="App.deleteQuestion(${idx})">
                        <svg class="w-4 h-4 sm:w-5 sm:h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
            `;
                ul.appendChild(li);
            });
        },

        cancelEditQuestion() {
            this.editingQuestionIndex = null;
            document.getElementById('btn-add-question-text').textContent = 'Add Question';
            document.getElementById('btn-cancel-edit-question').classList.add('hidden');
            document.getElementById('input-question-text').value = '';

            // Reset options
            for (let i = 0; i < 4; i++) {
                document.getElementById(`option-${i}`).value = '';
            }
            document.querySelectorAll('input[name="correct-option"]').forEach(r => r.checked = false);
            document.querySelector('input[name="question-type"][value="text"]').click();

            this.toast('Edit Cancelled');
        },

        openBulkImportModal() {
            document.getElementById('modal-bulk-import').classList.remove('hidden');
            document.getElementById('bulk-import-input').value = '';
        },

        closeBulkImportModal() {
            document.getElementById('modal-bulk-import').classList.add('hidden');
        },

        handleBulkImport() {
            const input = document.getElementById('bulk-import-input').value;
            if (!input.trim()) return;

            const set = DataManager.getSets().find(s => s.id === this.editingSetId);
            if (!set) return;

            // Split by [Q] but keep it
            const blocks = input.split(/(?=\[Q\])/i).filter(b => b.trim());
            let addedCount = 0;

            blocks.forEach(block => {
                // Extract Question
                const qMatch = block.match(/\[Q\]\s*(.*)/i);
                if (!qMatch) return;
                const questionText = qMatch[1].split('\n')[0].trim();

                const options = [];
                let correctIndex = 0;

                const labels = ['A', 'B', 'C', 'D'];
                labels.forEach((label) => {
                    const oRegex = new RegExp(`\\[${label}\\]\\s*(.*)`, 'i');
                    const oMatch = block.match(oRegex);
                    if (oMatch) {
                        let optText = oMatch[1].split('\n')[0].trim();
                        if (optText.startsWith('*')) {
                            correctIndex = options.length;
                            optText = optText.substring(1).trim();
                        }
                        if (optText) options.push(optText);
                    }
                });

                if (questionText) {
                    if (options.length >= 2) {
                        // Import as MCQ
                        set.questions.push({
                            text: questionText,
                            type: 'mcq',
                            options: options,
                            correctIndex: correctIndex
                        });
                    } else {
                        // Import as Text Question
                        set.questions.push({
                            text: questionText,
                            type: 'text'
                        });
                    }
                    addedCount++;
                }
            });

            if (addedCount > 0) {
                DataManager.updateSet(set.id, set.questions);
                this.renderAdminQuestionList();
                this.renderAdminSetList();
                this.toast(`✅ Successfully imported ${addedCount} questions!`);
                this.closeBulkImportModal();
            } else {
                this.toast('❌ Invalid format! Please use [Q], [A], [B], etc.');
            }
        },

        deleteQuestion(idx) {
            const set = DataManager.getSets().find(s => s.id === this.editingSetId);
            if (!set) return;
            const q = set.questions[idx];

            this.showConfirm({
                title: 'Delete Question?',
                message: `Are you sure you want to delete "${q.text}"?`,
                confirmText: 'Yes, Delete',
                confirmColor: 'gradient-danger',
                icon: 'danger',
                onConfirm: () => {
                    set.questions.splice(idx, 1);
                    DataManager.updateSet(set.id, set.questions);
                    this.renderAdminQuestionList();
                    this.renderAdminSetList();
                    this.toast('Question Deleted');
                }
            });
        },

        handleAdminAddPunishment() {
            const name = document.getElementById('input-punishment-name');
            const min = document.getElementById('input-punishment-min');
            const max = document.getElementById('input-punishment-max');

            if (!name.value) return;
            DataManager.addPunishment(name.value, min.value, max.value);
            name.value = '';
            this.renderAdminPunishmentList();
            this.toast('Punishment Added');
        },

        renderAdminPunishmentList() {
            const ul = this.dom.admin.punishmentList;
            ul.innerHTML = '';
            DataManager.getPunishments().forEach(p => {
                const li = document.createElement('li');
                li.className = 'flex justify-between items-center gap-2 bg-slate-50 p-2.5 sm:p-3 rounded-lg border border-slate-100';
                li.innerHTML = `<span class="min-w-0 break-words text-sm sm:text-base">${p.name} <span class="bg-slate-200 text-[10px] sm:text-xs px-1.5 py-0.5 sm:px-2 rounded-full whitespace-nowrap">${p.min}-${p.max}</span></span> <button class="text-red-400 hover:text-red-600 text-xs sm:text-sm font-bold flex-shrink-0 px-2 py-1" onclick="App.deletePunishment('${p.id}')">Del</button>`;
                ul.appendChild(li);
            });
        },

        deletePunishment(id) {
            DataManager.deletePunishment(id);
            this.renderAdminPunishmentList();
        }
    };

    window.App = App;
    window.DataManager = DataManager;
    window.onload = () => App.init();

})();
