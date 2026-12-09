package net.infinityteknik.helpdesk.ui

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.google.android.material.button.MaterialButton
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import net.infinityteknik.helpdesk.R
import net.infinityteknik.helpdesk.data.*
import net.infinityteknik.helpdesk.service.LocationTrackingService
import net.infinityteknik.helpdesk.util.LocationPolicy
import net.infinityteknik.helpdesk.util.NotificationHelper
import net.infinityteknik.helpdesk.util.OfflineSyncManager
import java.text.SimpleDateFormat
import java.util.*

class MainActivity : AppCompatActivity() {
    companion object {
        const val TAB_HOME = 0
        const val TAB_TICKETS = 1
        const val TAB_REDAMAN = 2
        const val TAB_CHAT = 3
        const val TAB_MAP = 4
        const val TAB_ACCOUNT = 5
        const val TAB_COUNT = 6
        const val EXTRA_CPE_QUERY = "cpe_query"
    }
    private lateinit var cpeView: CpeDiagnosticsView
    private var cpeBusy = false
    private var cpeLoadedOnce = false
    private val managerRole get() = session.userRole in setOf("owner", "admin", "noc")
    private var staffOverview: org.json.JSONObject? = null
    private var staffBusy = false
    private var staffMapBusy = false
    private var lastStaffMapRefresh = 0L
    private var staffMap: StaffTrackingMapView? = null
    private lateinit var performancePanel: LinearLayout
    private lateinit var session: SessionManager
    private lateinit var pages: FrameLayout
    private lateinit var swipe: SwipeRefreshLayout
    private lateinit var syncBanner: TextView
    private lateinit var notificationCount: TextView
    private lateinit var heading: TextView
    private lateinit var headerBrandMark: ImageView
    private lateinit var headerAvatar: AvatarView
    private lateinit var ticketBadge: TextView
    private lateinit var apkBadge: TextView
    private lateinit var navigation: LinearLayout
    private lateinit var ticketsAdapter: TicketAdapter
    private lateinit var ticketList: RecyclerView
    private lateinit var ticketCount: TextView
    private lateinit var ticketEmpty: TextView
    private lateinit var searchInput: EditText
    private lateinit var homeRecent: LinearLayout
    private lateinit var activeTaskCard: ActiveTaskCard
    private var dashboardResumed = false
    private lateinit var gpsTitle: TextView
    private lateinit var gpsSummary: TextView
    private lateinit var accountGps: TextView
    private lateinit var mapSummary: TextView
    private lateinit var mapPreview: LinearLayout
    private lateinit var fieldMap: FieldTechnicianMapView
    private lateinit var chart: WeeklyTimelineChartView
    private lateinit var greeting: TextView
    private lateinit var accountName: TextView
    private lateinit var accountEmail: TextView
    private lateinit var accountAvatar: AvatarView
    private lateinit var roomList: RecyclerView
    private lateinit var roomStatus: TextView
    private lateinit var roomEmpty: TextView
    private lateinit var roomAdapter: ChatRoomAdapter
    private var rooms = emptyList<ChatRoom>()
    private var roomQuery = ""
    private var roomsLoading = false
    private var roomsLoaded = false
    private var roomError: String? = null
    private val profileLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (::accountName.isInitialized) {
            accountName.text = session.userName; accountEmail.text = session.userEmail
            accountAvatar.bind(session.userName.orEmpty(), session.userAvatar)
            if (::headerAvatar.isInitialized) headerAvatar.bind(session.userName.orEmpty(), session.userAvatar)
            greeting.text = "Halo, " + (session.userName ?: "Tim").substringBefore(" ") + "."
        }
    }
    private val statValues = mutableListOf<TextView>()
    private val screens = mutableListOf<View>()
    private val navIcons = mutableListOf<ImageView>()
    private val navLabels = mutableListOf<TextView>()
    private val filterLabels = mutableMapOf<String, TextView>()
    private var allTickets = emptyList<TicketItem>()
    private var notifications = emptyList<NotificationItem>()
    private var activeTab = 0
    private var ticketFilter = "active"
    private var query = ""
    private var loading = false
    private var realtimeRefreshPending = false
    private var hasData = false
    private var connected = true
    private var polling: Job? = null
    private var permissionsBusy = false
    private var selectedTicket: TicketItem? = null
    private var mobileConfiguration = MobileConfiguration()
    private var configurationJob: Job? = null
    private var configurationLastAttempt = 0L
    private var configurationAppVersion = 0L
    private var configurationRefreshPending = false
    private var configurationDialog: AlertDialog? = null
    private var offeredConfigurationVersion = -1L
    private var deferredConfigurationVersion = -1L
    private var acknowledgedConfigurationVersion = -1L
    private var acknowledgedAppVersionCode = -1L
    private var acknowledgementBusy = false
    private var pendingApkRelease: org.json.JSONObject? = null
    private var deferredApkRevisionInSession: String? = null
    private lateinit var homeSubtitle: TextView
    private lateinit var announcement: LinearLayout
    private lateinit var announcementTitle: TextView
    private lateinit var announcementBody: TextView
    private lateinit var activityPanel: LinearLayout
    private lateinit var configurationStatus: TextView
    private lateinit var apkUpdateCard: LinearLayout
    private lateinit var apkUpdateStatusTitle: TextView
    private lateinit var apkUpdateStatusDesc: TextView
    private lateinit var apkInstallNowButton: MaterialButton
    private val preferences by lazy { getSharedPreferences("helpdesk_permission_choices", MODE_PRIVATE) }

    private val detailLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.data?.getBooleanExtra("report_completed", false) == true) { ticketFilter = "all"; selectTab(1) }
        allTickets = OfflineSyncManager.getCachedTickets(this); render(); refreshTickets(false)
    }
    private var realtimeJob: Job? = null
    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionsBusy = false; updateGpsUi(); ensureService()
    }
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        permissionsBusy = false; maybeRequestLocation()
    }
    private val updates = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == NotificationHelper.ACTION_NOTIFICATION_SYNCED) {
                NotificationHelper.latestCachedPayload?.let { notifications = it.notifications }
                renderNotificationCount()
            }
            updateGpsUi(); updateSyncBanner()
            if (activeTab == TAB_MAP) renderMap()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        session = SessionManager(this)
        if (!session.isLoggedIn) { openLogin(); return }
        val packageInfo = packageManager.getPackageInfo(packageName, 0)
        configurationAppVersion = if (Build.VERSION.SDK_INT >= 28) packageInfo.longVersionCode else packageInfo.versionCode.toLong()
        mobileConfiguration = session.mobileConfigurationJson?.let { raw ->
            runCatching { MobileConfiguration.parse(raw, configurationAppVersion) }.getOrNull()
        } ?: MobileConfiguration()
        session.userId?.let { OfflineSyncManager.prepareAccount(this, it) }
        val initialCpeQuery = intent.getStringExtra(EXTRA_CPE_QUERY)?.trim().orEmpty()
        activeTab = when {
            intent.getBooleanExtra("report_completed", false) -> TAB_TICKETS
            initialCpeQuery.isNotEmpty() -> TAB_REDAMAN
            else -> savedInstanceState?.getInt("tab", 0) ?: 0
        }
        ticketFilter = if (intent.getBooleanExtra("report_completed", false)) "all" else savedInstanceState?.getString("filter") ?: "active"
        query = savedInstanceState?.getString("query") ?: ""
        setContentView(R.layout.activity_main)
        pages = findViewById(R.id.workspacePages)
        swipe = findViewById(R.id.swipeWorkspace)
        syncBanner = findViewById(R.id.tvSyncBanner)
        notificationCount = findViewById(R.id.tvNotificationCount)
        heading = findViewById(R.id.tvWorkspaceTitle)
        headerBrandMark = findViewById(R.id.ivBrandMark)
        headerAvatar = AvatarView(this).apply { bind(session.userName.orEmpty(), session.userAvatar) }
        findViewById<FrameLayout>(R.id.headerProfileContainer)?.apply {
            addView(headerAvatar, FrameLayout.LayoutParams(-1, -1))
            setOnClickListener { profileLauncher.launch(Intent(this@MainActivity, ProfileActivity::class.java)) }
        }
        navigation = findViewById(R.id.bottomNavigation)
        findViewById<ImageButton>(R.id.btnNotifications).setOnClickListener { showNotifications() }
        swipe.setColorSchemeColors(HelpdeskTheme.blue)
        swipe.setProgressBackgroundColorSchemeColor(HelpdeskTheme.surface)
        swipe.setOnRefreshListener {
            when (activeTab) {
                TAB_CHAT -> { swipe.isRefreshing = false; refreshRooms() }
                TAB_REDAMAN -> { swipe.isRefreshing = false; cpeView.triggerSearch(cpeView.getCurrentSource() == "olt") }
                else -> refreshTickets(true)
            }
        }
        swipe.setOnChildScrollUpCallback { _, _ ->
            when (activeTab) { TAB_TICKETS -> ticketList.canScrollVertically(-1); TAB_CHAT -> roomList.canScrollVertically(-1); TAB_MAP -> true; else -> screens[activeTab].canScrollVertically(-1) }
        }
        buildOverview(); buildTickets(); buildRedaman(); buildChats(); buildMap(); buildAccount(); buildNavigation()
        if (initialCpeQuery.isNotEmpty()) cpeView.setQueryAndSearch(initialCpeQuery)
        applyMobileConfiguration()
        selectTab(activeTab)
        allTickets = OfflineSyncManager.getCachedTickets(this)
        hasData = allTickets.isNotEmpty()
        notifications = session.getLocalNotifications()
        render()
        session.chatRoomsJson?.let { raw -> runCatching {
            val array = org.json.JSONArray(raw); rooms = (0 until array.length()).map { ApiClient.parseChatRoom(array.getJSONObject(it)) }; roomsLoaded = true
        } }
        renderRooms()
        NotificationHelper.ensureAlertChannel(this)
    }

    private fun dp(value: Int) = HelpdeskTheme.dp(this, value)
    private fun label(value: String, size: Float = 14f, color: Int = HelpdeskTheme.text, bold: Boolean = false) =
        HelpdeskTheme.text(this, value, size, color, bold)
    private fun column(padding: Int = 0) = HelpdeskTheme.column(this, padding)
    private fun gap(parent: LinearLayout, value: Int = 16) { parent.addView(View(this), LinearLayout.LayoutParams(1, dp(value))) }
    private fun addScreen(screen: View) { screens.add(screen); pages.addView(screen, FrameLayout.LayoutParams(-1, -1)) }
    private fun scroll(content: LinearLayout) = ScrollView(this).apply {
        isFillViewport = true
        clipToPadding = false
        setPadding(0, 0, 0, dp(100))
        addView(content)
    }
    private fun panel(padding: Int = 20) = column(padding).apply { background = HelpdeskTheme.shape(this@MainActivity) }
    private fun row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    private fun button(parent: LinearLayout, title: String, primary: Boolean = false, action: () -> Unit) {
        parent.addView(HelpdeskTheme.button(this, title, primary, action), LinearLayout.LayoutParams(-1, dp(48)))
    }
    private fun buildOverview() {
        val root = column(18)
        val topMeta = row()
        val wsBadge = HelpdeskTheme.pillBadge(
            this,
            when (session.userRole) { "owner" -> "OWNER WORKSPACE"; "admin" -> "ADMIN WORKSPACE"; "noc" -> "NOC WORKSPACE"; else -> "SUPPORT WORKSPACE" },
            HelpdeskTheme.navy,
            Color.WHITE,
            HelpdeskTheme.border
        ).apply { letterSpacing = .08f }
        topMeta.addView(wsBadge)
        topMeta.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        topMeta.addView(label(SimpleDateFormat("EEE, dd MMM", Locale("id", "ID")).apply { timeZone = TimeZone.getTimeZone("Asia/Jakarta") }.format(Date()), 11.5f, HelpdeskTheme.crimson, true))
        root.addView(topMeta)
        gap(root, 14)
        greeting = label("Halo, " + (session.userName ?: "Tim").substringBefore(" ") + ".", 28f, HelpdeskTheme.navy, bold = true)
        root.addView(greeting)
        gap(root, 4)
        homeSubtitle = label(mobileConfiguration.homeSubtitle, 13f, HelpdeskTheme.muted)
        root.addView(homeSubtitle)
        gap(root, 18)

        // Hero Obsidian Card + Floating Overlapping Metric Card (Reference #4)
        val heroStack = column()
        val darkHero = column(18).apply {
            background = HelpdeskTheme.heroObsidian(this@MainActivity, 24)
            setPadding(dp(20), dp(18), dp(20), dp(28))
            isClickable = true; isFocusable = true; contentDescription = "Total tiket"
            setOnClickListener { ticketFilter = "all"; selectTab(1); renderTickets() }
            HelpdeskTheme.interactive(this)
        }
        val heroTop = row()
        heroTop.addView(label("Total Tiket Penugasan", 12.5f, Color.argb(220, 255, 255, 255), true), LinearLayout.LayoutParams(0, -2, 1f))
        heroTop.addView(label("Lihat Semua  ↗", 11f, Color.WHITE, true).apply {
            background = HelpdeskTheme.shape(this@MainActivity, Color.argb(38, 255, 255, 255), 99, Color.argb(60, 255, 255, 255))
            setPadding(dp(10), dp(4), dp(10), dp(4))
        })
        darkHero.addView(heroTop)
        gap(darkHero, 10)
        val totalNumber = label("—", 34f, Color.WHITE, true)
        statValues.add(totalNumber)
        darkHero.addView(totalNumber)
        darkHero.addView(label("Seluruh tiket penugasan aktif & riwayat", 11.5f, Color.argb(185, 255, 255, 255)))
        heroStack.addView(darkHero)

        val floatingStats = panel(14).apply {
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.surface, 22, HelpdeskTheme.border)
            elevation = dp(4).toFloat()
        }
        val statRow = row()
        val subTitles = listOf("Dalam Proses", "SLA Terlewat", "Tiket Selesai")
        val subFilters = listOf("working", "overdue", "done")
        val subColors = listOf(HelpdeskTheme.navy, HelpdeskTheme.crimson, HelpdeskTheme.green)
        for (i in 0..2) {
            val col = column().apply {
                gravity = Gravity.CENTER
                setPadding(dp(4), dp(6), dp(4), dp(6))
                isClickable = true; isFocusable = true; contentDescription = subTitles[i]
                setOnClickListener { ticketFilter = subFilters[i]; selectTab(1); renderTickets() }
                HelpdeskTheme.interactive(this)
            }
            val valTv = label("—", 22f, subColors[i], true).apply { gravity = Gravity.CENTER }
            statValues.add(valTv)
            col.addView(valTv)
            gap(col, 2)
            col.addView(label(subTitles[i], 10.5f, HelpdeskTheme.muted, true).apply { gravity = Gravity.CENTER; maxLines = 1 })
            statRow.addView(col, LinearLayout.LayoutParams(0, -2, 1f))
            if (i < 2) {
                statRow.addView(View(this).apply { setBackgroundColor(HelpdeskTheme.dividerHairline) }, LinearLayout.LayoutParams(dp(1), dp(34)))
            }
        }
        floatingStats.addView(statRow)
        heroStack.addView(floatingStats, LinearLayout.LayoutParams(-1, -2).apply {
            topMargin = dp(-16)
            marginStart = dp(4)
            marginEnd = dp(4)
        })
        root.addView(heroStack, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(16) })

        activeTaskCard = ActiveTaskCard(this).apply {
            onOpenTicket = { openTicket(it, if (it.status == "in_progress") 2 else 0) }
            onViewWorkingTickets = { ticketFilter = "working"; selectTab(1); renderTickets() }
        }
        root.addView(activeTaskCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(16) })

        announcement = panel(16)
        announcement.background = HelpdeskTheme.shape(this, HelpdeskTheme.surface, 22, HelpdeskTheme.crimsonBorder)
        val annHeader = row()
        annHeader.addView(HelpdeskTheme.pillBadge(this, "INFO TIM", Color.WHITE, HelpdeskTheme.crimson, Color.TRANSPARENT))
        announcementTitle = label("Informasi tim", 14.5f, HelpdeskTheme.navy, true)
        annHeader.addView(announcementTitle, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(8) })
        announcementBody = label("", 13f, HelpdeskTheme.text)
        announcement.addView(annHeader); gap(announcement, 8); announcement.addView(announcementBody)
        root.addView(announcement, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(16) })

        val activity = panel(18)
        activityPanel = activity
        activity.addView(label("Aktivitas tiket", 16.5f, HelpdeskTheme.navy, bold = true))
        activity.addView(label("Tiket masuk · 7 hari terakhir · WIB", 11f, HelpdeskTheme.muted))
        chart = WeeklyTimelineChartView(this)
        activity.addView(chart, LinearLayout.LayoutParams(-1, dp(185)).apply { topMargin = dp(14) })
        root.addView(activity); gap(root, 14)

        performancePanel = panel(18)
        performancePanel.visibility = if (managerRole) View.VISIBLE else View.GONE
        root.addView(performancePanel); gap(root, 14)

        val gps = panel(18).apply { visibility = if (managerRole) View.GONE else View.VISIBLE }
        gps.background = OrbitBackdrop()
        gpsTitle = label("Status lokasi", 14f, HelpdeskTheme.navy, bold = true)
        gpsSummary = label("", 12f, HelpdeskTheme.muted)
        gps.addView(gpsTitle); gap(gps, 6); gps.addView(gpsSummary)
        gps.setOnClickListener { showLocationHelp() }; gps.isFocusable = true
        root.addView(gps); gap(root, 20)

        val titleRow = row()
        titleRow.addView(label("Tiket terbaru", 17.5f, HelpdeskTheme.navy, bold = true), LinearLayout.LayoutParams(0, -2, 1f))
        titleRow.addView(label("Lihat semua", 12f, HelpdeskTheme.crimson, true).apply {
            setPadding(dp(8), dp(10), 0, dp(10))
            setOnClickListener { ticketFilter = "active"; selectTab(1); renderTickets() }
            isFocusable = true
        })
        root.addView(titleRow)
        homeRecent = column(); root.addView(homeRecent); gap(root, 24)
        root.addView(label("HelpDesk  /  Your support, simplified.", 10f, HelpdeskTheme.muted))
        addScreen(scroll(root))
    }
    private fun buildTickets() {
        val root = column(18)
        root.addView(label(if (managerRole) "Tiket tim" else "Tiket kamu", 26f, HelpdeskTheme.navy, bold = true))
        ticketCount = label("Memuat penugasan...", 12f, HelpdeskTheme.muted)
        root.addView(ticketCount); gap(root, 14)
        val searchBox = row().apply {
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.surface, 99, HelpdeskTheme.border)
            setPadding(dp(14), 0, dp(14), 0)
        }
        val searchIcon = ImageView(this).apply {
            setImageResource(R.drawable.ic_ln_search)
            setColorFilter(HelpdeskTheme.muted)
        }
        searchBox.addView(searchIcon, LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginEnd = dp(10) })
        searchInput = EditText(this).apply {
            hint = "Cari nomor, judul, atau pelanggan..."
            textSize = 13f
            setTextColor(HelpdeskTheme.text); setHintTextColor(HelpdeskTheme.muted)
            background = null
            setPadding(0, 0, 0, 0)
            isSingleLine = true
            inputType = android.text.InputType.TYPE_CLASS_TEXT
            setText(query); contentDescription = "Cari tiket"
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { query = s?.toString().orEmpty(); renderTickets() }
                override fun afterTextChanged(s: Editable?) {}
            })
        }
        searchBox.addView(searchInput, LinearLayout.LayoutParams(0, dp(48), 1f))
        root.addView(searchBox, LinearLayout.LayoutParams(-1, dp(48))); gap(root, 12)
        val chips = row()
        listOf("active" to "Aktif", "working" to "Dikerjakan", "pending" to "Menunggu", "done" to "Selesai", "all" to "Semua").forEach { (key, name) ->
            val chip = label(name, 11.5f).apply {
                gravity = Gravity.CENTER; minHeight = dp(38)
                setPadding(dp(16), 0, dp(16), 0)
                setOnClickListener { ticketFilter = key; renderTickets() }
                isFocusable = true
            }
            filterLabels[key] = chip
            chips.addView(chip, LinearLayout.LayoutParams(-2, dp(38)).apply { marginEnd = dp(8) })
        }
        root.addView(HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(chips) })
        gap(root, 14)
        ticketEmpty = label("Belum ada tiket yang cocok.", 13f, HelpdeskTheme.muted).apply { gravity = Gravity.CENTER; setPadding(0, dp(32), 0, dp(24)) }
        root.addView(ticketEmpty)
        ticketsAdapter = TicketAdapter(this, { openTicket(it, if (it.status == "in_progress") 2 else 0, it.status in setOf("open", "assigned", "reopened")) }, { openTicket(it) }, { openTicket(it, 1) })
        ticketList = RecyclerView(this).apply {
            layoutManager = LinearLayoutManager(this@MainActivity)
            adapter = ticketsAdapter
            clipToPadding = false
            setPadding(0, 0, 0, dp(92))
        }
        root.addView(ticketList, LinearLayout.LayoutParams(-1, 0, 1f))
        addScreen(root)
    }

    private fun buildChats() {
        val root = column(18)
        root.addView(label("Chat tim", 26f, HelpdeskTheme.navy, bold = true))
        roomStatus = label("Memuat grup tiket...", 12f, HelpdeskTheme.muted); root.addView(roomStatus); gap(root, 14)
        val searchBox = row().apply {
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.surface, 99, HelpdeskTheme.border)
            setPadding(dp(14), 0, dp(14), 0)
        }
        searchBox.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_ln_search)
            setColorFilter(HelpdeskTheme.muted)
        }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginEnd = dp(10) })
        val search = EditText(this).apply {
            hint = "Cari grup, tiket, atau pesan terakhir..."; textSize = 13f; isSingleLine = true
            setTextColor(HelpdeskTheme.text); setHintTextColor(HelpdeskTheme.muted)
            background = null; setPadding(0, 0, 0, 0)
            addTextChangedListener(object:TextWatcher {
                override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int) {}
                override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) { roomQuery=s.toString(); renderRooms() }
                override fun afterTextChanged(s:Editable?) {}
            })
        }
        searchBox.addView(search, LinearLayout.LayoutParams(0, dp(48), 1f))
        root.addView(searchBox, LinearLayout.LayoutParams(-1, dp(48))); gap(root, 14)
        roomAdapter = ChatRoomAdapter { room -> startActivity(Intent(this,TeamChatActivity::class.java)
            .putExtra("ticket_id",room.ticketId).putExtra("ticket_number",room.ticketNumber).putExtra("title",room.title)) }
        roomList = RecyclerView(this).apply {
            layoutManager = LinearLayoutManager(this@MainActivity)
            adapter = roomAdapter
            clipToPadding = false
            setPadding(0, 0, 0, dp(92))
        }
        roomEmpty = label("",14f,HelpdeskTheme.muted).apply { gravity=Gravity.CENTER; setPadding(dp(18),dp(28),dp(18),dp(28)) }
        root.addView(roomEmpty); root.addView(roomList,LinearLayout.LayoutParams(-1,0,1f)); addScreen(root)
    }
    private fun renderRooms() {
        if(!::roomAdapter.isInitialized) return
        val query=roomQuery.trim()
        val filtered=rooms.filter { query.isBlank() || (it.ticketNumber.toString()+" "+it.title+" "+it.department+" "+it.lastMessage.orEmpty()).contains(query,true) }
        roomAdapter.submitList(filtered)
        roomStatus.text=roomError ?: if(roomsLoaded) rooms.size.toString()+" grup sesuai akses tiket kamu"+(if(!OfflineSyncManager.isOnline(this)) " · Offline" else "") else "Memuat grup tiket..."
        roomEmpty.visibility=if(filtered.isEmpty()) View.VISIBLE else View.GONE
        roomEmpty.text=when { !roomsLoaded -> "Grup akan muncul setelah terhubung ke helpdesk."; query.isNotEmpty() -> "Tidak ada grup yang cocok dengan pencarian."; else -> "Belum ada grup tiket.\nGrup akan muncul saat kamu masuk dalam tim penanganan." }
    }
    private fun refreshRooms() {
        if(roomsLoading || !OfflineSyncManager.isOnline(this)) { renderRooms(); return }
        val token=session.token ?: return
        roomsLoading=true
        lifecycleScope.launch {
            try {
                ApiClient.getChatRooms(session.serverUrl,token).onSuccess { fetched ->
                    if(session.token!=token) return@onSuccess
                    rooms=fetched; roomsLoaded=true; roomError=null
                    session.chatRoomsJson=org.json.JSONArray(rooms.map { room -> org.json.JSONObject().apply {
                        put("ticketId",room.ticketId); put("ticketNumber",room.ticketNumber); put("title",room.title); put("status",room.status)
                        put("department",org.json.JSONObject().put("name",room.department)); put("updatedAt",room.updatedAt)
                        if(room.lastMessage!=null) put("lastMessage",org.json.JSONObject().put("id",room.lastMessageId).put("authorId",room.lastAuthorId)
                            .put("content",room.lastMessage).put("authorName",room.lastAuthor).put("createdAt",room.updatedAt))
                    } }).toString()
                }.onFailure { error ->
                    if(error is ApiException && error.statusCode==401) { expireSession(); return@onFailure }
                    roomError="Grup belum dapat diperbarui. Tarik untuk mencoba lagi."
                }
                renderRooms()
            } finally { roomsLoading=false; if(activeTab==TAB_CHAT) swipe.isRefreshing=false }
        }
    }

    private fun buildRedaman() {
        cpeView = CpeDiagnosticsView(this).apply {
            onSearchRequested = { q, mode -> runCpeLookup(q, mode) }
            onOltSearchRequested = { q, forceRefresh -> runOltLookup(q, forceRefresh) }
            onRefreshDeviceRequested = { deviceId -> refreshCpeDevice(deviceId) }
            onRebootRequested = { dev -> confirmRebootOnu(dev) }
            onEditWanRequested = { dev, iface -> showWanDialog(dev, iface) }
            onAddWanRequested = { dev -> showWanDialog(dev, null, isAdd = true) }
            onEditSsidRequested = { dev, ssid -> showSsidDialog(dev, ssid) }
            onAddSsidRequested = { dev -> showSsidDialog(dev, null) }
            onOpenLinkedTicket = { linked ->
                val cached = allTickets.firstOrNull { it.id == linked.id }
                if (cached != null) openTicket(cached)
                else detailLauncher.launch(Intent(this@MainActivity, TicketDetailActivity::class.java)
                    .putExtra(TicketDetailActivity.EXTRA_TICKET_ID, linked.id)
                    .putExtra(TicketDetailActivity.EXTRA_TICKET_NUMBER, linked.ticketNumber)
                    .putExtra(TicketDetailActivity.EXTRA_TITLE, linked.title))
            }
        }
        addScreen(cpeView)
    }

    private fun confirmRebootOnu(dev: CpeDeviceData) {
        val labelName = dev.wan.pppoeUsername ?: dev.serialNumber ?: dev.deviceId
        AlertDialog.Builder(this)
            .setTitle("Reboot ONU / ONT?")
            .setMessage("Kirim perintah restart jarak jauh ke $labelName? Koneksi pelanggan akan terputus ±1–2 menit.")
            .setPositiveButton("Reboot Sekarang") { _, _ ->
                runCpeAction(dev.deviceId, "reboot")
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun showWanDialog(dev: CpeDeviceData, iface: CpeWanInterfaceData?, isAdd: Boolean = false) {
        val box = column(18)
        val modes = listOf("PPPoE", "IPoE", "Bridge")
        val existingMode = iface?.connectionType.orEmpty()
        var chosenMode = when {
            isAdd -> "PPPoE"
            existingMode.contains("bridge", ignoreCase = true) -> "Bridge"
            existingMode.contains("pppoe", ignoreCase = true) -> "PPPoE"
            else -> "IPoE"
        }

        val modeRow = row()
        val modeButtons = linkedMapOf<String, TextView>()
        val etUser = EditText(this).apply {
            hint = "Username PPPoE (misal: budi@infinity)"
            textSize = 13f
            setText(if (isAdd) "" else (iface?.pppoeUsername ?: dev.wan.pppoeUsername ?: ""))
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        val etPass = EditText(this).apply {
            hint = if (isAdd) "Password PPPoE" else "Password baru (kosongkan jika tetap)"
            textSize = 13f
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        fun syncModeUi() {
            modeButtons.forEach { (m, tv) ->
                val active = m == chosenMode
                tv.background = HelpdeskTheme.shape(this, if (active) HelpdeskTheme.blue else HelpdeskTheme.canvas, 10, if (active) HelpdeskTheme.blue else HelpdeskTheme.border)
                tv.setTextColor(if (active) Color.WHITE else HelpdeskTheme.text)
            }
            val pppVisible = if (chosenMode == "PPPoE") View.VISIBLE else View.GONE
            etUser.visibility = pppVisible
            etPass.visibility = pppVisible
        }
        modes.forEach { m ->
            val tv = label(m, 12f, bold = true).apply {
                gravity = Gravity.CENTER
                minHeight = dp(38)
                setOnClickListener { chosenMode = m; syncModeUi() }
            }
            modeButtons[m] = tv
            modeRow.addView(tv, LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(6) })
        }
        box.addView(label("Mode Koneksi", 11.5f, HelpdeskTheme.muted, true)); gap(box, 6)
        box.addView(modeRow); gap(box, 10)
        box.addView(etUser); gap(box, 8)
        box.addView(etPass); gap(box, 8)

        val etVlan = EditText(this).apply {
            hint = "VLAN ID (opsional, 1–4094)"
            textSize = 13f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER
            setText(if (isAdd) "" else (iface?.vlanId?.toString() ?: ""))
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        val cbEnable = CheckBox(this).apply { text = "Interface Aktif (Enable)"; isChecked = true; setTextColor(HelpdeskTheme.text) }
        val cbNat = CheckBox(this).apply { text = "Aktifkan NAT"; isChecked = true; setTextColor(HelpdeskTheme.text) }
        box.addView(etVlan); gap(box, 8)
        box.addView(cbEnable); box.addView(cbNat)
        syncModeUi()

        AlertDialog.Builder(this)
            .setTitle(if (isAdd) "Tambah Interface WAN Baru" else "Edit Parameter WAN")
            .setView(scroll(box).apply { setPadding(0, 0, 0, 0) })
            .setPositiveButton(if (isAdd) "Tambah WAN" else "Simpan WAN") { _, _ ->
                val payload = org.json.JSONObject().apply {
                    if (!isAdd && !iface?.path.isNullOrBlank()) put("interfacePath", iface!!.path)
                    put("wanMode", chosenMode)
                    if (chosenMode == "PPPoE") {
                        val u = etUser.text.toString().trim()
                        if (isAdd && u.isEmpty()) { toast("Username PPPoE wajib diisi"); return@setPositiveButton }
                        if (u.isNotEmpty()) put("pppoeUsername", u)
                        val p = etPass.text.toString().trim()
                        if (p.isNotEmpty()) put("pppoePassword", p)
                    }
                    etVlan.text.toString().trim().toIntOrNull()?.takeIf { it in 1..4094 }?.let { put("vlanId", it) }
                    put("enabled", cbEnable.isChecked)
                    if (chosenMode != "Bridge") put("natEnabled", cbNat.isChecked)
                }
                runCpeAction(dev.deviceId, if (isAdd) "add_wan" else "edit_wan", payload)
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun showSsidDialog(dev: CpeDeviceData, existing: CpeSsidData?) {
        val isAdd = existing == null
        val box = column(18)
        val etName = EditText(this).apply {
            hint = "Nama SSID WiFi"
            textSize = 13f
            setText(existing?.ssid ?: "")
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        val etPass = EditText(this).apply {
            hint = if (isAdd) "Password WiFi (min. 8 karakter)" else "Password WiFi baru (kosongkan jika tetap)"
            textSize = 13f
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        val etChannel = EditText(this).apply {
            hint = "Channel (Auto, 1, 6, 11, 149)"
            textSize = 13f
            val rawCh = existing?.channel?.let { Regex("\\d+").find(it)?.value }
            setText(if (existing?.channel != null && !existing.channel.contains("auto", true) && rawCh != null) rawCh else "Auto")
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.canvas, 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isSingleLine = true
        }
        var selectedBand = if (existing?.band == "5GHz") "5GHz" else "2.4GHz"
        val cbEnable = CheckBox(this).apply { text = "SSID Aktif (Broadcast)"; isChecked = existing?.enabled ?: true; setTextColor(HelpdeskTheme.text) }

        box.addView(label("Nama SSID", 11.5f, HelpdeskTheme.muted, true)); gap(box, 6)
        box.addView(etName); gap(box, 8)
        box.addView(etPass); gap(box, 8)
        box.addView(etChannel); gap(box, 8)
        if (isAdd) {
            val bandRow = row()
            val bandViews = linkedMapOf<String, TextView>()
            fun syncBand() {
                bandViews.forEach { (b, tv) ->
                    val act = b == selectedBand
                    tv.background = HelpdeskTheme.shape(this, if (act) HelpdeskTheme.blue else HelpdeskTheme.canvas, 10, if (act) HelpdeskTheme.blue else HelpdeskTheme.border)
                    tv.setTextColor(if (act) Color.WHITE else HelpdeskTheme.text)
                }
            }
            listOf("2.4GHz", "5GHz").forEach { b ->
                val tv = label(b, 12f, bold = true).apply {
                    gravity = Gravity.CENTER; minHeight = dp(38)
                    setOnClickListener { selectedBand = b; syncBand() }
                }
                bandViews[b] = tv
                bandRow.addView(tv, LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(6) })
            }
            syncBand()
            box.addView(label("Band Prioritas", 11.5f, HelpdeskTheme.muted, true)); gap(box, 6)
            box.addView(bandRow); gap(box, 8)
        }
        box.addView(cbEnable)

        AlertDialog.Builder(this)
            .setTitle(if (isAdd) "Tambah / Aktifkan SSID Baru" else "Edit SSID (Slot ${existing!!.index})")
            .setView(scroll(box).apply { setPadding(0, 0, 0, 0) })
            .setPositiveButton(if (isAdd) "Tambah SSID" else "Simpan SSID") { _, _ ->
                val ssidStr = etName.text.toString().trim()
                if (ssidStr.isEmpty()) { toast("Nama SSID wajib diisi"); return@setPositiveButton }
                val pw = etPass.text.toString().trim()
                if (pw.isNotEmpty() && pw.length < 8) { toast("Password WiFi minimal 8 karakter"); return@setPositiveButton }
                val payload = org.json.JSONObject().apply {
                    if (!isAdd) put("ssidIndex", existing!!.index)
                    put("ssid", ssidStr)
                    if (pw.isNotEmpty()) put("wlanPassword", pw)
                    put("enabled", cbEnable.isChecked)
                    put("band", selectedBand)
                    put("channel", etChannel.text.toString().trim().ifEmpty { "Auto" })
                }
                runCpeAction(dev.deviceId, if (isAdd) "add_ssid" else "edit_ssid", payload)
            }
            .setNegativeButton("Batal", null)
            .show()
    }

    private fun runCpeAction(deviceId: String, action: String, payload: org.json.JSONObject = org.json.JSONObject()) {
        val token = session.token ?: return
        if (!OfflineSyncManager.isOnline(this)) { toast("Perangkat sedang offline."); return }
        cpeView.setRefreshingDevice(deviceId)
        lifecycleScope.launch {
            ApiClient.executeCpeAction(session.serverUrl, token, deviceId, action, payload)
                .onSuccess { result ->
                    result.device?.let { cpeView.updateSingleDevice(it) } ?: cpeView.setRefreshingDevice(null)
                    toast(result.message)
                }
                .onFailure {
                    cpeView.setRefreshingDevice(null)
                    toast(it.message ?: "Gagal mengirim perintah ke ONT")
                }
        }
    }

    private fun runCpeLookup(query: String, mode: String) {
        if (cpeBusy) return
        val token = session.token ?: return
        if (!OfflineSyncManager.isOnline(this)) { cpeView.showError("Perangkat sedang offline. Sambungkan internet lalu coba lagi."); return }
        cpeBusy = true; cpeLoadedOnce = true
        cpeView.setLoadingState(true)
        lifecycleScope.launch {
            try {
                ApiClient.lookupCpeDevices(session.serverUrl, token, query, mode)
                    .onSuccess { if (session.token == token) cpeView.bindPayload(it) }
                    .onFailure { error ->
                        if (error is ApiException && error.statusCode == 401) { expireSession(); return@onFailure }
                        cpeView.showError(error.message ?: "Diagnostik belum dapat dimuat.")
                    }
            } finally { cpeBusy = false }
        }
    }

    private fun refreshCpeDevice(deviceId: String) {
        val token = session.token ?: return
        cpeView.setRefreshingDevice(deviceId)
        lifecycleScope.launch {
            ApiClient.refreshCpeDevice(session.serverUrl, token, deviceId)
                .onSuccess { result ->
                    result.device?.let { cpeView.updateSingleDevice(it) } ?: cpeView.setRefreshingDevice(null)
                    toast(result.message)
                }
                .onFailure { cpeView.setRefreshingDevice(null); toast(it.message ?: "Gagal menyegarkan parameter ONT") }
        }
    }

    private fun runOltLookup(query: String, forceRefresh: Boolean) {
        if (cpeBusy) return
        val token = session.token ?: return
        if (!OfflineSyncManager.isOnline(this)) { cpeView.showError("Perangkat sedang offline. Sambungkan internet lalu coba lagi."); return }
        cpeBusy = true
        cpeView.setLoadingState(true)
        lifecycleScope.launch {
            try {
                ApiClient.lookupOltOnus(session.serverUrl, token, query, forceRefresh)
                    .onSuccess { if (session.token == token) cpeView.bindOltPayload(it) }
                    .onFailure { error ->
                        if (error is ApiException && error.statusCode == 401) { expireSession(); return@onFailure }
                        cpeView.showError(error.message ?: "Data OLT SNMP belum dapat dimuat.")
                    }
            } finally { cpeBusy = false }
        }
    }
    private fun buildMap() {
        val root = column(20)
        if (managerRole) {
            root.addView(label("Live tracking tim", 26f, bold = true)); gap(root, 8)
            mapSummary = label("GPS terbaru dan topologi jaringan", 12f, HelpdeskTheme.muted)
            root.addView(mapSummary); gap(root, 12)
            staffMap = StaffTrackingMapView(this)
            root.addView(staffMap, LinearLayout.LayoutParams(-1, 0, 1f)); addScreen(root); return
        }
        root.addView(label("Peta penugasan", 28f, bold = true))
        mapSummary = label("", 12f, HelpdeskTheme.muted); root.addView(mapSummary); gap(root, 12)
        root.addView(label("Sebaran koordinat tiket. Buka navigasi untuk rute jalan.", 11f, HelpdeskTheme.muted)); gap(root, 16)
        val controls = row()
        listOf("Pusatkan" to { fieldMap.recenterOnTechnician() }, "+" to { fieldMap.zoomIn() }, "−" to { fieldMap.zoomOut() }).forEach { (name, action) ->
            controls.addView(HelpdeskTheme.button(this, name, false, action), LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
        }
        root.addView(controls); gap(root, 12)
        fieldMap = FieldTechnicianMapView(this).apply {
            background = HelpdeskTheme.shape(this@MainActivity); clipToOutline = true
            setOnTicketPinClickListener { selectedTicket = it; renderMapPreview(it) }
        }
        root.addView(fieldMap, LinearLayout.LayoutParams(-1, 0, 1f))
        mapPreview = panel(16)
        root.addView(mapPreview, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        addScreen(root)
    }

    private fun buildAccount() {
        val root = column(18)
        root.addView(label("Akun kamu", 26f, HelpdeskTheme.navy, bold = true)); gap(root, 18)
        val identity = panel(20)
        identity.background = OrbitBackdrop()
        accountAvatar = AvatarView(this).apply { bind(session.userName.orEmpty(), session.userAvatar) }
        identity.addView(accountAvatar, LinearLayout.LayoutParams(dp(58), dp(58))); gap(identity, 14)
        accountName = label(session.userName ?: "Tim", 21f, HelpdeskTheme.navy, bold = true); identity.addView(accountName)
        accountEmail = label(session.userEmail.orEmpty(), 13f, HelpdeskTheme.muted); identity.addView(accountEmail); gap(identity, 10)
        identity.addView(
            HelpdeskTheme.pillBadge(
                this,
                ProfileActivity.roleLabel(session.userRole) + " · v" + packageManager.getPackageInfo(packageName, 0).versionName,
                HelpdeskTheme.navy,
                HelpdeskTheme.indigoPillBg,
                Color.TRANSPARENT
            )
        )
        gap(identity, 16); button(identity, "Edit profil  ↗") { profileLauncher.launch(Intent(this, ProfileActivity::class.java)) }
        root.addView(identity); gap(root, 14)
        val tracking = panel(18)
        tracking.addView(label("Lokasi & notifikasi", 16f, HelpdeskTheme.navy, bold = true)); gap(tracking, 6)
        accountGps = label("", 12f, HelpdeskTheme.muted); tracking.addView(accountGps); gap(tracking, 14)
        if (managerRole) tracking.addView(HelpdeskTheme.neutralButton(this, "Buka live tracking tim") { selectTab(TAB_MAP) }, LinearLayout.LayoutParams(-1, dp(46)))
        else tracking.addView(HelpdeskTheme.neutralButton(this, "Periksa izin lokasi") { showLocationHelp() }, LinearLayout.LayoutParams(-1, dp(46)))
        gap(tracking, 8)
        tracking.addView(HelpdeskTheme.neutralButton(this, "Pengaturan notifikasi") { NotificationHelper.openNotificationSettings(this) }, LinearLayout.LayoutParams(-1, dp(46)))
        gap(tracking, 8)
        tracking.addView(HelpdeskTheme.neutralButton(this, "Pengaturan baterai aplikasi") { safeOpen(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName))) }, LinearLayout.LayoutParams(-1, dp(46)))
        root.addView(tracking); gap(root, 14)
        button(root, "Sinkronkan data sekarang") { refreshTickets(true) }; gap(root, 14)
        apkUpdateCard = panel(18)
        apkUpdateStatusTitle = label("Pembaruan Aplikasi Android", 16f, HelpdeskTheme.navy, bold = true)
        apkUpdateStatusDesc = label("", 12f, HelpdeskTheme.muted)
        apkUpdateCard.addView(apkUpdateStatusTitle); gap(apkUpdateCard, 6)
        apkUpdateCard.addView(apkUpdateStatusDesc); gap(apkUpdateCard, 12)
        apkInstallNowButton = HelpdeskTheme.button(this, "Update Aplikasi Sekarang", true) {
            pendingApkRelease?.let { startApkInstallFlow(it) }
        }.apply { visibility = View.GONE }
        apkUpdateCard.addView(apkInstallNowButton, LinearLayout.LayoutParams(-1, dp(46)))
        apkUpdateCard.addView(
            HelpdeskTheme.neutralButton(this, "Periksa Pembaruan Aplikasi & Tampilan") {
                deferredApkRevisionInSession = null
                refreshMobileConfiguration(manual = true, force = true)
            },
            LinearLayout.LayoutParams(-1, dp(46)).apply { topMargin = dp(8) }
        )
        root.addView(apkUpdateCard); gap(root, 14)
        val updatesPanel = panel(18)
        updatesPanel.addView(label("Konfigurasi tampilan", 16f, HelpdeskTheme.navy, bold = true)); gap(updatesPanel, 6)
        configurationStatus = label("", 12f, HelpdeskTheme.muted)
        updatesPanel.addView(configurationStatus); gap(updatesPanel, 12)
        updatesPanel.addView(HelpdeskTheme.neutralButton(this, "Sinkronkan tampilan remote") { refreshMobileConfiguration(true) }, LinearLayout.LayoutParams(-1, dp(46)))
        root.addView(updatesPanel); gap(root, 14)
        renderApkUpdatePanel()
        root.addView(HelpdeskTheme.neutralButton(this, "Buka helpdesk di browser") { safeOpen(Intent(Intent.ACTION_VIEW, Uri.parse(session.webUrl))) }, LinearLayout.LayoutParams(-1, dp(46))); gap(root, 10)
        button(root, "Keluar dari akun", false) { confirmLogout() }; gap(root, 20)
        root.addView(label("Draf dan antrean offline disimpan per akun. GPS hanya aktif saat ada pekerjaan yang belum selesai.", 11f, HelpdeskTheme.muted))
        addScreen(scroll(root))
    }

    private fun buildNavigation() {
        val labels = listOf("Beranda", "Tiket", "Redaman", "Chat", "Peta", "Pengaturan")
        val icons = listOf(R.drawable.ic_ln_home, R.drawable.ic_ln_tasks, R.drawable.ic_ln_activity, R.drawable.ic_ln_chat_round, R.drawable.ic_ln_map, R.drawable.ic_ln_user)
        labels.forEachIndexed { index, name ->
            val item = column().apply {
                gravity = Gravity.CENTER; isClickable = true; isFocusable = true; contentDescription = name
                setOnClickListener { selectTab(index) }
            }
            val icon = ImageView(this).apply { setImageResource(icons[index]); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }
            val text = label(name, 8.5f).apply { maxLines = 1; isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END; gravity = Gravity.CENTER }
            navIcons.add(icon); navLabels.add(text)
            val iconRow = FrameLayout(this).apply {
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(24)).apply { gravity = Gravity.CENTER }
            }
            iconRow.addView(icon, FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
            if (index == 1) {
                ticketBadge = label("", 9f, Color.WHITE, bold = true).apply {
                    gravity = Gravity.CENTER
                    minWidth = dp(16)
                    setPadding(dp(4), dp(1), dp(4), dp(1))
                    background = HelpdeskTheme.shape(this@MainActivity, Color.rgb(220, 38, 38), 10, Color.TRANSPARENT)
                    visibility = View.GONE
                }
                iconRow.addView(ticketBadge, FrameLayout.LayoutParams(-2, dp(15), Gravity.TOP or Gravity.END).apply {
                    topMargin = 0
                    rightMargin = 0
                })
            }
            if (index == TAB_ACCOUNT) {
                apkBadge = label("!", 9f, Color.WHITE, bold = true).apply {
                    gravity = Gravity.CENTER
                    minWidth = dp(15)
                    setPadding(dp(4), dp(1), dp(4), dp(1))
                    background = HelpdeskTheme.shape(this@MainActivity, Color.rgb(220, 38, 38), 10, Color.TRANSPARENT)
                    visibility = View.GONE
                }
                iconRow.addView(apkBadge, FrameLayout.LayoutParams(-2, dp(15), Gravity.TOP or Gravity.END).apply {
                    topMargin = 0
                    rightMargin = 0
                })
            }
            item.addView(iconRow)
            item.addView(text, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(2) })
            navigation.addView(item, LinearLayout.LayoutParams(0, dp(58), 1f).apply { setMargins(dp(1), 0, dp(1), 0) })
        }
    }

    private fun selectTab(index: Int) {
        val changed=activeTab!=index
        activeTab = index.coerceIn(0, TAB_COUNT - 1)
        screens.forEachIndexed { i, screen -> screen.visibility = if (i == activeTab) View.VISIBLE else View.GONE }
        for (i in 0 until TAB_COUNT) {
            val active = i == activeTab
            navigation.getChildAt(i).background = HelpdeskTheme.shape(
                this,
                if (active) Color.argb(26, 237, 2, 38) else Color.TRANSPARENT,
                22,
                if (active) Color.argb(60, 237, 2, 38) else Color.TRANSPARENT
            )
            navigation.getChildAt(i).isSelected = active
            navIcons[i].setColorFilter(if (active) HelpdeskTheme.crimson else HelpdeskTheme.muted)
            navLabels[i].setTextColor(if (active) HelpdeskTheme.crimson else HelpdeskTheme.muted)
        }
        heading.text = listOf("HelpDesk", "Daftar tiket", "Cek redaman", "Chat tim", "Peta lapangan", "Pengaturan & Akun")[activeTab]
        swipe.isEnabled = activeTab != TAB_MAP
        if (::activeTaskCard.isInitialized) activeTaskCard.setHostActive(dashboardResumed && activeTab == 0)
        if (activeTab == TAB_TICKETS) renderTickets()
        if (activeTab == TAB_REDAMAN && !cpeLoadedOnce && ::cpeView.isInitialized) runCpeLookup(cpeView.getCurrentQuery(), cpeView.getCurrentMode())
        if (activeTab == TAB_CHAT) { renderRooms(); refreshRooms() }
        if (activeTab == TAB_MAP) renderMap()
        if(changed && (Build.VERSION.SDK_INT<26 || android.animation.ValueAnimator.areAnimatorsEnabled())) {
            screens[activeTab].apply { alpha=0f; translationY=dp(8).toFloat(); animate().alpha(1f).translationY(0f).setDuration(180).start() }
        }
    }

    private fun render() {
        activeTaskCard.bind(allTickets, session.userRole.orEmpty())
        activeTaskCard.setHostActive(dashboardResumed && activeTab == 0)
        val active = allTickets.count { !LocationPolicy.isFinished(it.status) }
        ticketBadge.text = if (active > 99) "99+" else active.toString()
        ticketBadge.visibility = if (active > 0) View.VISIBLE else View.GONE
        if (navLabels.size > 1) {
            navLabels[1].text = if (active > 0) "Tiket ($active)" else "Tiket"
        }
        navigation.getChildAt(1).contentDescription = "Tiket, $active harus dikerjakan"
        val working = allTickets.count { it.status in setOf("accepted", "on_site", "in_progress") }
        val overdue = allTickets.count { !LocationPolicy.isFinished(it.status) && (TicketAdapter.parseIsoDate(it.slaResolutionDue)?.time ?: Long.MAX_VALUE) < System.currentTimeMillis() }
        val done = allTickets.count { it.status in setOf("resolved", "closed") }
        listOf(allTickets.size, working, overdue, done).forEachIndexed { index, count -> statValues[index].text = if (hasData) count.toString() else "—" }
        if (hasData) session.activeTicketsCount = active
        val zone = TimeZone.getTimeZone("Asia/Jakarta")
        val day = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }
        val keys = (6 downTo 0).map { offset -> Calendar.getInstance(zone).apply { add(Calendar.DAY_OF_YEAR, -offset) }.time }
        chart.setData(keys.map { date -> allTickets.count { TicketAdapter.parseIsoDate(it.createdAt)?.let { created -> day.format(created) == day.format(date) } == true } }.toIntArray(),
            keys.map { SimpleDateFormat("EEE", Locale("id", "ID")).apply { timeZone = zone }.format(it) })
        homeRecent.removeAllViews()
        if (hasData && active > 0) homeRecent.addView(label("$active tiket aktif menunggu penanganan", 13.5f, HelpdeskTheme.crimson, bold = true).apply { setPadding(0, 0, 0, dp(10)); setOnClickListener { selectTab(1) } })
        val recent = allTickets.filter { !LocationPolicy.isFinished(it.status) }.take(mobileConfiguration.recentTicketLimit)
        if (recent.isEmpty()) {
            homeRecent.addView(label(if (hasData) "Tidak ada tiket aktif. Semua sudah tertangani." else "Tiket akan tampil setelah data berhasil dimuat.", 13f, HelpdeskTheme.muted))
        } else {
            val grouped = panel(14)
            recent.forEachIndexed { idx, ticket ->
                val rowCard = column(12).apply {
                    background = HelpdeskTheme.shape(this@MainActivity, HelpdeskTheme.subtleSurface, 16, Color.TRANSPARENT)
                    isClickable = true; isFocusable = true; setOnClickListener { openTicket(ticket) }
                    HelpdeskTheme.interactive(this)
                }
                val topRow = row()
                topRow.addView(label("#" + ticket.ticketNumber, 11f, HelpdeskTheme.navy, true), LinearLayout.LayoutParams(0, -2, 1f))
                topRow.addView(HelpdeskTheme.pillBadge(this, NotificationHelper.formatStatusName(ticket.status), HelpdeskTheme.indigoPillText, HelpdeskTheme.indigoPillBg, Color.TRANSPARENT))
                rowCard.addView(topRow)
                gap(rowCard, 6)
                rowCard.addView(label(ticket.title, 14f, HelpdeskTheme.text, bold = true))
                gap(rowCard, 3)
                rowCard.addView(label(ticket.reporterName ?: "Pelanggan", 11.5f, HelpdeskTheme.muted))
                grouped.addView(rowCard)
                if (idx < recent.size - 1) {
                    grouped.addView(HelpdeskTheme.dashedDivider(this), LinearLayout.LayoutParams(-1, dp(2)).apply {
                        topMargin = dp(10)
                        bottomMargin = dp(10)
                    })
                }
            }
            homeRecent.addView(grouped)
        }
        renderStaffOverview()
        updateGpsUi(); updateSyncBanner(); renderTickets(); renderNotificationCount()
        if (activeTab == TAB_MAP) renderMap()
    }

    private fun renderTickets() {
        if (!::ticketsAdapter.isInitialized) return
        val filtered = allTickets.filter { ticket ->
            val matches = when (ticketFilter) {
                "active" -> !LocationPolicy.isFinished(ticket.status)
                "working" -> ticket.status in setOf("accepted", "on_site", "in_progress")
                "pending" -> ticket.status in setOf("pending", "waiting_for_user", "waiting_for_third_party")
                "done" -> ticket.status in setOf("resolved", "closed")
                "overdue" -> !LocationPolicy.isFinished(ticket.status) && (TicketAdapter.parseIsoDate(ticket.slaResolutionDue)?.time ?: Long.MAX_VALUE) < System.currentTimeMillis()
                else -> true
            }
            matches && (query.isBlank() || listOf(ticket.title, ticket.ticketNumber.toString(), ticket.reporterName.orEmpty(), ticket.reporterAddress.orEmpty()).any { it.contains(query.trim(), ignoreCase = true) })
        }.sortedWith(compareBy<TicketItem> { if (LocationPolicy.isFinished(it.status)) 1 else 0 }.thenBy { listOf("critical", "high", "medium", "low").indexOf(it.priority).let { rank -> if (rank < 0) 4 else rank } }.thenBy { TicketAdapter.parseIsoDate(it.slaResolutionDue)?.time ?: Long.MAX_VALUE })
        ticketsAdapter.submitList(filtered)
        ticketCount.text = filtered.size.toString() + " tiket · " + if (ticketFilter == "overdue") "SLA terlewat" else "urut prioritas & batas SLA"
        ticketEmpty.visibility = if (filtered.isEmpty()) View.VISIBLE else View.GONE
        filterLabels.forEach { (key, chip) ->
            val active = key == ticketFilter
            chip.background = HelpdeskTheme.shape(
                this,
                if (active) HelpdeskTheme.navy else HelpdeskTheme.surface,
                99,
                if (active) HelpdeskTheme.navy else HelpdeskTheme.border
            )
            chip.setTextColor(if (active) Color.WHITE else HelpdeskTheme.text)
            chip.isSelected = active
        }
    }

    private fun renderMap() {
        if (managerRole) { refreshStaffMap(); return }
        val active = allTickets.filter { !LocationPolicy.isFinished(it.status) }
        val mapped = active.count { LocationPolicy.hasCoordinates(it.latitude, it.longitude) }
        mapSummary.text = mapped.toString() + " titik tersedia · " + (active.size - mapped) + " tiket belum memiliki koordinat"
        val fresh = LocationPolicy.isFresh(session.lastUpdateTime)
        fieldMap.setMapData(if (fresh) session.lastLatitude else 0.0, if (fresh) session.lastLongitude else 0.0, active, selectedTicket?.id)
        val chosen = selectedTicket?.let { selected -> active.firstOrNull { it.id == selected.id } }
        if (chosen != null) renderMapPreview(chosen)
        else {
            mapPreview.removeAllViews()
            mapPreview.addView(label(if (mapped == 0) "Belum ada koordinat tiket. Perbarui titik pelanggan dari halaman detail." else "Ketuk pin untuk melihat tiket dan membuka navigasi.", 12f, HelpdeskTheme.muted))
        }
    }
    private fun renderMapPreview(ticket: TicketItem) {
        selectedTicket = ticket; mapPreview.removeAllViews()
        mapPreview.addView(label("#" + ticket.ticketNumber + " · " + ticket.title, 14f, bold = true))
        mapPreview.addView(label(ticket.reporterAddress ?: "Alamat belum tersedia", 11f, HelpdeskTheme.muted)); gap(mapPreview, 12)
        button(mapPreview, "Buka detail & navigasi", true) { openTicket(ticket) }
    }
    private fun refreshTickets(showLoading: Boolean) {
        if (loading || !session.isLoggedIn) { swipe.isRefreshing = false; return }
        val token = session.token ?: return
        loading = true
        if (showLoading) swipe.isRefreshing = true
        lifecycleScope.launch {
            try {
                if (OfflineSyncManager.isOnline(this@MainActivity)) OfflineSyncManager.flushAllPendingQueues(this@MainActivity, session)
                val result = ApiClient.getTickets(session.serverUrl, token)
                result.onSuccess {
                    val pending = OfflineSyncManager.getQueuedActions(this@MainActivity)
                    connected = true; allTickets = it.map { ticket ->
                        val action = pending.lastOrNull { action -> action.ticketId == ticket.id && action.actionType in setOf("work_report", "status_update") }
                        if (action != null) ticket.copy(status = if (action.actionType == "work_report") "resolved" else action.status ?: ticket.status) else ticket
                    }; hasData = true
                    OfflineSyncManager.saveCachedTickets(this@MainActivity, allTickets)
                    render(); refreshStaffOverview()
                    NotificationHelper.syncAndDispatchNotifications(this@MainActivity, session, it)?.let { payload -> notifications = payload.notifications }
                }.onFailure {
                    connected = false
                    if (it is ApiException && it.statusCode in setOf(401, 403)) { expireSession(); return@launch }
                    val cached = OfflineSyncManager.getCachedTickets(this@MainActivity)
                    if (cached.isNotEmpty()) { allTickets = cached; hasData = true }
                }
                render(); ensureService(); maybeRequestLocation()
            } finally {
                loading = false; swipe.isRefreshing = false
                if (realtimeRefreshPending && !isFinishing) { realtimeRefreshPending = false; refreshTickets(false) }
            }
        }
    }

    private fun hasLocationPermission() = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private fun locationEnabled() = LocationManagerCompat.isLocationEnabled(getSystemService(LOCATION_SERVICE) as LocationManager)

    private fun maybeRequestLocation() {
        if (permissionsBusy || session.userRole != "agent" || session.activeTicketsCount <= 0 || hasLocationPermission()) return
        if (!preferences.getBoolean("asked_location", false)) {
            preferences.edit().putBoolean("asked_location", true).apply()
            permissionsBusy = true
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }

    private fun showLocationHelp() {
        if (session.userRole != "agent") { toast("Pelacakan lokasi hanya untuk akun teknisi."); return }
        if (session.activeTicketsCount <= 0) { toast("GPS otomatis aktif saat kamu memiliki tiket yang belum selesai."); return }
        if (!hasLocationPermission()) {
            if (!preferences.getBoolean("asked_location", false) || shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) {
                permissionsBusy = true; preferences.edit().putBoolean("asked_location", true).apply()
                locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            } else safeOpen(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName)))
        } else if (!locationEnabled()) safeOpen(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        else {
            try {
                ContextCompat.startForegroundService(this, Intent(this, LocationTrackingService::class.java).setAction(LocationTrackingService.ACTION_FORCE_PING))
                toast("Memperbarui lokasi...")
            } catch (_: RuntimeException) { toast("Lokasi belum dapat dimulai. Coba buka ulang aplikasi.") }
        }
    }

    private fun ensureService() {
        if (!session.isLoggedIn || isFinishing) return
        try { ContextCompat.startForegroundService(this, Intent(this, LocationTrackingService::class.java).setAction(LocationTrackingService.ACTION_START)) }
        catch (_: RuntimeException) { session.isDutyActive = false; updateGpsUi() }
    }

    private fun updateGpsUi() {
        if (!::gpsTitle.isInitialized) return
        if (managerRole) { accountGps.text = "Pantau lokasi teknisi di tab Peta. Lokasi terakhir ditandai terpisah dari GPS yang baru dikirim."; return }
        val ready = LocationPolicy.canTrack(session.isLoggedIn, session.userRole, session.activeTicketsCount, hasLocationPermission(), locationEnabled())
        val fresh = LocationPolicy.isFresh(session.lastUpdateTime)
        val title = when {
            session.userRole != "agent" -> "Lokasi khusus teknisi"
            session.activeTicketsCount <= 0 -> "GPS siaga · Tidak ada tiket aktif"
            !hasLocationPermission() -> "GPS memerlukan izin lokasi"
            !locationEnabled() -> "GPS perangkat belum aktif"
            !ready || !session.isDutyActive -> "GPS sedang disiapkan"
            !fresh -> "Mencari lokasi terbaru..."
            !OfflineSyncManager.isOnline(this) -> "GPS aktif · Menunggu koneksi"
            else -> "GPS aktif · Lokasi terbaru"
        }
        val summary = if (ready && fresh && LocationPolicy.hasCoordinates(session.lastLatitude, session.lastLongitude)) {
            String.format(Locale.US, "%.5f, %.5f · ±%.0f m", session.lastLatitude, session.lastLongitude, session.lastAccuracy)
        } else "Aktif otomatis saat ada tiket. Ketuk untuk memeriksa lokasi."
        gpsTitle.text = title
        gpsTitle.setTextColor(if (ready && fresh && session.isDutyActive) HelpdeskTheme.green else HelpdeskTheme.text)
        gpsSummary.text = summary
        accountGps.text = title + "\n\nGPS mengirim lokasi setiap 5 menit selama ada pekerjaan aktif (mode optimal & hemat baterai). Izin notifikasi tidak menghalangi izin lokasi."
    }

    private fun updateSyncBanner() {
        val pending = OfflineSyncManager.getTotalPendingSyncCount(this)
        syncBanner.visibility = if (!connected || !OfflineSyncManager.isOnline(this) || pending > 0) View.VISIBLE else View.GONE
        syncBanner.text = when {
            pending > 0 -> pending.toString() + " perubahan tersimpan · Akan dikirim saat terhubung. Ketuk untuk mencoba."
            hasData -> "Koneksi belum tersedia · Menampilkan tiket tersimpan. Tarik untuk mencoba lagi."
            else -> "Data belum dapat dimuat · Periksa koneksi lalu tarik untuk mencoba lagi."
        }
        syncBanner.setOnClickListener { refreshTickets(true) }
    }

    private fun renderNotificationCount() {
        val count = notifications.count { !it.isRead }
        notificationCount.visibility = if (count > 0) View.VISIBLE else View.GONE
        notificationCount.text = if (count > 9) "9+" else count.toString()
    }

    private fun showNotifications() {
        val content = column(20)
        content.addView(label("Notifikasi", 22f, bold = true)); gap(content)
        val dialog = AlertDialog.Builder(this).setView(scroll(content)).setPositiveButton("Tutup", null).create()
        if (notifications.any { !it.isRead }) {
            val markRead = HelpdeskTheme.button(this, "Tandai semua dibaca") {}
            markRead.setOnClickListener {
                markRead.isEnabled = false; markRead.text = "Menyimpan..."
                lifecycleScope.launch {
                    val saved = NotificationHelper.markAllRead(this@MainActivity, session, notifications)
                    if (saved) {
                        notifications = NotificationHelper.latestCachedPayload?.notifications ?: notifications.map { it.copy(isRead = true) }
                        renderNotificationCount(); dialog.dismiss(); toast("Semua notifikasi sudah dibaca.")
                    } else {
                        markRead.isEnabled = true; markRead.text = "Tandai semua dibaca"
                        toast("Belum tersimpan. Periksa koneksi lalu coba lagi.")
                    }
                }
            }
            content.addView(markRead); gap(content, 12)
        }
        if (notifications.isEmpty()) content.addView(label("Belum ada notifikasi baru.", 13f, HelpdeskTheme.muted))
        notifications.take(20).forEach { notification ->
            val item = panel(14)
            item.addView(label(notification.title, 14f, bold = !notification.isRead))
            item.addView(label(notification.message, 12f, HelpdeskTheme.muted))
            item.isClickable = true; item.isFocusable = true
            item.setOnClickListener {
                session.markLocalNotificationRead(notification.id)
                notifications = notifications.map { if (it.id == notification.id) it.copy(isRead = true) else it }
                renderNotificationCount()
                lifecycleScope.launch { session.token?.let { ApiClient.markNotificationRead(session.serverUrl, it, notification.id) } }
                dialog.dismiss()
                notification.ticketId?.let { id ->
                    val cached = allTickets.firstOrNull { it.id == id }
                    if (cached != null) openTicket(cached, if (notification.type == "new_message") 1 else 0)
                    else detailLauncher.launch(Intent(this, TicketDetailActivity::class.java)
                        .putExtra(TicketDetailActivity.EXTRA_TICKET_ID, id)
                        .putExtra(TicketDetailActivity.EXTRA_TICKET_NUMBER, notification.ticketNumber)
                        .putExtra(TicketDetailActivity.EXTRA_TITLE, notification.ticketTitle)
                        .putExtra(TicketDetailActivity.EXTRA_INITIAL_TAB, if (notification.type == "new_message") 1 else 0))
                }
            }
            content.addView(item); gap(content, 8)
        }
        dialog.show()
    }

    private fun openTicket(ticket: TicketItem, tab: Int = 0, accept: Boolean = false) {
        if(tab==1) { startActivity(Intent(this,TeamChatActivity::class.java).putExtra("ticket_id",ticket.id).putExtra("ticket_number",ticket.ticketNumber).putExtra("title",ticket.title)); return }
        detailLauncher.launch(Intent(this, TicketDetailActivity::class.java).apply {
            putExtra(TicketDetailActivity.EXTRA_TICKET_ID, ticket.id)
            putExtra(TicketDetailActivity.EXTRA_TICKET_NUMBER, ticket.ticketNumber)
            putExtra(TicketDetailActivity.EXTRA_TITLE, ticket.title)
            putExtra(TicketDetailActivity.EXTRA_STATUS, ticket.status)
            putExtra(TicketDetailActivity.EXTRA_PRIORITY, ticket.priority)
            putExtra(TicketDetailActivity.EXTRA_TYPE, ticket.ticketType)
            putExtra(TicketDetailActivity.EXTRA_REPORTER_NAME, ticket.reporterName)
            putExtra(TicketDetailActivity.EXTRA_REPORTER_PHONE, ticket.reporterPhone)
            putExtra(TicketDetailActivity.EXTRA_REPORTER_ADDRESS, ticket.reporterAddress)
            putExtra(TicketDetailActivity.EXTRA_REPORTER_MAP_URL, ticket.reporterMapUrl)
            putExtra(TicketDetailActivity.EXTRA_LATITUDE, ticket.latitude ?: 0.0)
            putExtra(TicketDetailActivity.EXTRA_LONGITUDE, ticket.longitude ?: 0.0)
            putExtra(TicketDetailActivity.EXTRA_DESCRIPTION, ticket.description)
            putExtra(TicketDetailActivity.EXTRA_INITIAL_TAB, tab)
            putExtra("accept_ticket", accept)
        })
    }

    private fun confirmLogout() {
        val pending = OfflineSyncManager.getTotalPendingSyncCount(this)
        AlertDialog.Builder(this).setTitle("Keluar dari HelpDesk?")
            .setMessage(if (pending > 0) pending.toString() + " perubahan offline tetap tersimpan untuk akun ini. Masuk kembali untuk menyinkronkannya." else "Kamu dapat masuk kembali lewat web atau akun.")
            .setNegativeButton("Batal", null).setPositiveButton("Keluar") { _, _ -> expireSession() }.show()
    }
    private fun expireSession() {
        val oldToken = session.token
        stopService(Intent(this, LocationTrackingService::class.java))
        polling?.cancel()
        session.logout()
        lifecycleScope.launch {
            if (oldToken != null) kotlinx.coroutines.withTimeoutOrNull(2500) { ApiClient.stopLocation(session.serverUrl, oldToken) }
            openLogin()
        }
    }
    private fun openLogin() {
        startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
    }
    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    private fun safeOpen(intent: Intent) {
        try { startActivity(intent) } catch (_: RuntimeException) { toast("Aplikasi yang diperlukan belum tersedia.") }
    }

    private fun applyMobileConfiguration() {
        homeSubtitle.text = if (managerRole) when (session.userRole) { "owner" -> "Statistik operasional, kinerja tim, dan pantauan lokasi."; "admin" -> "Pantau tiket aktif, prioritas, dan penanganan tim."; else -> "Kendali operasional jaringan dan koordinasi teknisi." } else mobileConfiguration.homeSubtitle
        announcement.visibility = if (mobileConfiguration.announcementBody.isBlank()) View.GONE else View.VISIBLE
        announcementTitle.text = mobileConfiguration.announcementTitle.ifBlank { "Informasi tim" }
        announcementBody.text = mobileConfiguration.announcementBody
        activityPanel.visibility = if (mobileConfiguration.showActivityChart) View.VISIBLE else View.GONE
        configurationStatus.text = if (mobileConfiguration.version == 0L) "Pengaturan bawaan · diperbarui otomatis saat online."
            else "Konfigurasi v${mobileConfiguration.version} aktif · tersimpan untuk penggunaan offline."
        applyLauncherIconPreset(mobileConfiguration.appIconPreset)
        applyBrandIcon(mobileConfiguration.brandIconUrl, mobileConfiguration.appIconPreset)
    }

    private fun applyLauncherIconPreset(preset: String) {
        val allowed = mapOf(
            "default" to "net.infinityteknik.helpdesk.LauncherDefault",
            "emerald" to "net.infinityteknik.helpdesk.LauncherEmerald",
            "onyx" to "net.infinityteknik.helpdesk.LauncherOnyx",
            "sunset" to "net.infinityteknik.helpdesk.LauncherSunset",
            "mono" to "net.infinityteknik.helpdesk.LauncherMono"
        )
        val chosen = if (preset in allowed) preset else "default"
        val prev = preferences.getString("active_launcher_icon_preset", "default")
        if (prev == chosen) return
        runCatching {
            allowed.forEach { (key, className) ->
                val state = if (key == chosen) {
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                } else {
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                }
                packageManager.setComponentEnabledSetting(
                    android.content.ComponentName(packageName, className),
                    state,
                    PackageManager.DONT_KILL_APP
                )
            }
            preferences.edit().putString("active_launcher_icon_preset", chosen).apply()
        }
    }

    private fun applyBrandIcon(brandIconUrl: String?, preset: String) {
        if (!::headerBrandMark.isInitialized) return
        val fallbackRes = when (preset) {
            "emerald" -> R.drawable.ic_brand_mark_emerald
            "onyx" -> R.drawable.ic_brand_mark_onyx
            "sunset" -> R.drawable.ic_brand_mark_sunset
            "mono" -> R.drawable.ic_brand_mark_mono
            else -> R.drawable.ic_brand_mark
        }
        if (brandIconUrl.isNullOrBlank()) {
            headerBrandMark.setImageResource(fallbackRes)
            return
        }
        lifecycleScope.launch {
            val bitmap = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                runCatching {
                    val base = java.net.URL(session.serverUrl)
                    val target = java.net.URL(base, brandIconUrl)
                    if (target.protocol != "https" || target.host != base.host) return@runCatching null
                    target.openConnection().apply { connectTimeout = 6000; readTimeout = 6000 }.getInputStream().use { input ->
                        val bytes = input.readBytes()
                        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    }
                }.getOrNull()
            }
            if (bitmap != null) {
                headerBrandMark.setImageBitmap(bitmap)
                headerBrandMark.background = HelpdeskTheme.shape(this@MainActivity, Color.TRANSPARENT, 10, Color.TRANSPARENT)
                headerBrandMark.clipToOutline = true
            } else {
                headerBrandMark.setImageResource(fallbackRes)
            }
        }
    }

    private fun refreshMobileConfiguration(manual: Boolean = false, force: Boolean = false) {
        if (configurationJob?.isActive == true) { if (force || manual) configurationRefreshPending = true; return }
        val now = android.os.SystemClock.elapsedRealtime()
        if (!manual && !force && configurationLastAttempt > 0 && now - configurationLastAttempt < 60_000) return
        val token = session.token ?: return
        val account = session.userId ?: return
        configurationLastAttempt = now
        configurationJob = lifecycleScope.launch {
            try {
            val result = ApiClient.getMobileConfiguration(session.serverUrl, token)
            if (!isActive || session.token != token || session.userId != account) return@launch
            val raw = result.getOrNull()
            if (raw != null) {
                acknowledgeMobileConfiguration()
                if (showApkUpdate(raw, manual)) return@launch
            }
            val incoming = raw?.let { runCatching { MobileConfiguration.parse(it, configurationAppVersion) }.getOrNull() }
            if (incoming != null) {
                if (incoming.version != mobileConfiguration.version && incoming.version > 0) {
                    configurationStatus.text = "Pembaruan v${incoming.version} tersedia · menunggu diterapkan."
                    if ((manual || deferredConfigurationVersion != incoming.version) && (configurationDialog?.isShowing != true || offeredConfigurationVersion != incoming.version)) {
                        configurationDialog?.dismiss()
                        offeredConfigurationVersion = incoming.version
                        configurationDialog = AlertDialog.Builder(this@MainActivity)
                            .setTitle("Pembaruan tersedia")
                            .setMessage("Pembaruan tampilan v${incoming.version} dari pengelola helpdesk.\n\n" + incoming.releaseNote.ifBlank { "Pengaturan tampilan terbaru tersedia untuk tim." } + "\n\nTerapkan sekarang? Draft laporan dan data offline tetap tersimpan.")
                            .setPositiveButton("Terapkan sekarang") { _, _ ->
                                if (session.token == token && session.userId == account) {
                                    session.mobileConfigurationJson = raw
                                    mobileConfiguration = incoming
                                    applyMobileConfiguration(); render(); acknowledgeMobileConfiguration()
                                    toast("Pembaruan v${incoming.version} berhasil diterapkan.")
                                }
                            }
                            .setNegativeButton("Nanti") { _, _ -> deferredConfigurationVersion = incoming.version }
                            .setOnCancelListener { deferredConfigurationVersion = incoming.version }
                            .create().also { it.show() }
                    }
                } else {
                    session.mobileConfigurationJson = raw
                    mobileConfiguration = incoming
                    applyMobileConfiguration()
                    acknowledgeMobileConfiguration()
                    showApkUpdate(raw, manual)
                    if (manual) toast("Konfigurasi tampilan sudah terbaru.")
                }
            } else {
                configurationStatus.text = "Belum dapat memeriksa pembaruan. Pengaturan terakhir tetap digunakan."
                if (manual) toast("Belum dapat memuat pembaruan. Coba lagi saat online.")
            }
            } finally {
                configurationJob = null
                if (configurationRefreshPending && !isFinishing) {
                    configurationRefreshPending = false
                    refreshMobileConfiguration(force = true)
                }
            }
        }
    }

    private fun acknowledgeMobileConfiguration() {
        if (acknowledgementBusy) return
        if (acknowledgedConfigurationVersion == mobileConfiguration.version && acknowledgedAppVersionCode == configurationAppVersion) return
        val token = session.token ?: return
        val account = session.userId
        val version = mobileConfiguration.version
        val currentAppCode = configurationAppVersion
        acknowledgementBusy = true
        lifecycleScope.launch {
            try {
                val appVersion = packageManager.getPackageInfo(packageName, 0).versionName ?: "3.10.0"
                val result = ApiClient.acknowledgeConfiguration(session.serverUrl, token, version, currentAppCode, appVersion)
                if (result.isSuccess && session.token == token && session.userId == account) {
                    acknowledgedConfigurationVersion = version
                    acknowledgedAppVersionCode = currentAppCode
                }
            } finally { acknowledgementBusy = false }
        }
    }

    private fun startApkInstallFlow(apk: org.json.JSONObject) {
        startActivity(Intent(this, AppUpdateActivity::class.java).putExtra("release", apk.toString()))
    }

    private fun renderApkUpdatePanel() {
        if (!::apkUpdateCard.isInitialized) return
        val installedName = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "3.10.0"
        val release = pendingApkRelease
        val pendingCode = release?.optLong("versionCode") ?: 0L
        if (release != null && pendingCode > configurationAppVersion) {
            apkUpdateCard.background = HelpdeskTheme.shape(this, HelpdeskTheme.crimsonSoft, 22, HelpdeskTheme.crimsonBorder)
            val nextVer = release.optString("versionName").take(24)
            apkUpdateStatusTitle.text = "Update Aplikasi Tersedia (v$nextVer)"
            apkUpdateStatusTitle.setTextColor(HelpdeskTheme.crimson)
            val notes = release.optString("releaseNotes").take(240).ifBlank { "Pembaruan fitur & perbaikan terbaru siap dipasang tanpa menghapus data." }
            apkUpdateStatusDesc.text = "Terpasang: v$installedName (Build $configurationAppVersion)\n$notes"
            apkInstallNowButton.visibility = View.VISIBLE
            apkInstallNowButton.text = "Update ke v$nextVer Sekarang"
            if (::apkBadge.isInitialized) apkBadge.visibility = View.VISIBLE
        } else {
            apkUpdateCard.background = HelpdeskTheme.shape(this)
            apkUpdateStatusTitle.text = "Pembaruan Aplikasi Android"
            apkUpdateStatusTitle.setTextColor(HelpdeskTheme.text)
            apkUpdateStatusDesc.text = "Terpasang: v$installedName (Build $configurationAppVersion) · Aplikasi sudah menggunakan versi terbaru."
            apkInstallNowButton.visibility = View.GONE
            if (::apkBadge.isInitialized) apkBadge.visibility = View.GONE
        }
    }

    private fun showApkUpdate(raw: String, manual: Boolean): Boolean {
        val apk = runCatching { org.json.JSONObject(raw).optJSONObject("apk") }.getOrNull()
        if (apk == null) {
            pendingApkRelease = null
            renderApkUpdatePanel()
            return false
        }
        val code = apk.optLong("versionCode")
        if (code <= configurationAppVersion) {
            pendingApkRelease = null
            renderApkUpdatePanel()
            val revision = apk.optString("revision")
            if (revision.isNotBlank() && preferences.getString("installed_apk_revision", "") != revision) lifecycleScope.launch {
                if (UpdateReporter.send(this@MainActivity, apk, "installed")) preferences.edit().putString("installed_apk_revision", revision).apply()
            }
            return false
        }
        pendingApkRelease = apk
        renderApkUpdatePanel()
        if (configurationDialog?.isShowing == true) return false
        val revision = apk.optString("revision", code.toString())
        if (!manual && deferredApkRevisionInSession == revision) return false
        lifecycleScope.launch { UpdateReporter.send(this@MainActivity, apk, "offered") }
        val onDeferred: () -> Unit = {
            deferredApkRevisionInSession = revision
            lifecycleScope.launch { UpdateReporter.send(this@MainActivity, apk, "cancelled", "Update ditunda pengguna, diarahkan ke tab Pengaturan") }
            if (activeTab != TAB_ACCOUNT) selectTab(TAB_ACCOUNT)
            toast("Pembaruan ditunda. Anda dapat memperbarui dari tab Pengaturan.")
        }
        configurationDialog = AlertDialog.Builder(this)
            .setTitle("Update HelpDesk v" + apk.optString("versionName").take(24) + " tersedia")
            .setMessage(
                "Tersedia pembaruan resmi untuk akun kamu (" + ProfileActivity.roleLabel(session.userRole) + "). Pemasangan dilakukan langsung tanpa uninstall atau install ulang manual.\n\n" +
                    apk.optString("releaseNotes").take(1000)
            )
            .setPositiveButton("Update Sekarang") { _, _ -> startApkInstallFlow(apk) }
            .setNegativeButton("Nanti (Ke Pengaturan)") { _, _ -> onDeferred() }
            .setOnCancelListener { onDeferred() }
            .create().also { it.show() }
        return true
    }

    private fun refreshStaffOverview() {
        if (!managerRole || staffBusy) return
        val token = session.token ?: return; staffBusy = true
        lifecycleScope.launch {
            try { ApiClient.getStaffOverview(session.serverUrl, token).onSuccess { if (session.token == token) { staffOverview = it; renderStaffOverview() } }.onFailure { if (staffOverview == null) { performancePanel.removeAllViews(); performancePanel.addView(label("Ringkasan tim belum tersedia. Periksa koneksi lalu sinkronkan kembali.", 13f, HelpdeskTheme.muted)) } } }
            finally { staffBusy = false }
        }
    }
    private fun renderStaffOverview() {
        if (!managerRole) return
        homeSubtitle.text = when(session.userRole) { "owner" -> "Statistik operasional, kinerja tim, dan pantauan lokasi."; "admin" -> "Pantau tiket aktif, prioritas, dan penanganan tim."; else -> "Kendali operasional jaringan dan koordinasi teknisi." }
        performancePanel.removeAllViews()
        performancePanel.addView(label(if (session.userRole == "owner") "Kinerja teknisi" else "Koordinasi tim", 18f, bold = true)); gap(performancePanel, 6)
        performancePanel.addView(label("Penugasan tiket masuk 30 hari terakhir", 11f, HelpdeskTheme.muted)); gap(performancePanel, 14)
        val data = staffOverview ?: return
        val stats = data.optJSONObject("stats") ?: return
        val daily = data.optJSONArray("daily") ?: org.json.JSONArray()
        val zone = TimeZone.getTimeZone("Asia/Jakarta")
        val keys = (6 downTo 0).map { offset -> Calendar.getInstance(zone).apply { add(Calendar.DAY_OF_YEAR, -offset) }.time }
        val formatter = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }
        chart.setData(keys.map { date -> (0 until daily.length()).map { daily.getJSONObject(it) }.firstOrNull { it.optString("date") == formatter.format(date) }?.optInt("count") ?: 0 }.toIntArray(), keys.map { SimpleDateFormat("EEE", Locale("id", "ID")).apply { timeZone = zone }.format(it) })
        listOf("total", "working", "overdue", "completed").forEachIndexed { i, key -> statValues[i].text = stats.optInt(key).toString() }
        val active = stats.optInt("active")
        ticketBadge.text = if (active > 99) "99+" else active.toString(); ticketBadge.visibility = if (active > 0) View.VISIBLE else View.GONE
        val people = data.optJSONArray("performance") ?: org.json.JSONArray()
        for (i in 0 until minOf(people.length(), 8)) {
            val person = people.getJSONObject(i)
            performancePanel.addView(label(person.optString("name"), 14f, HelpdeskTheme.navy, bold = true))
            performancePanel.addView(label(person.optInt("completed").toString() + " selesai · " + person.optInt("active") + " aktif · " + person.optInt("assigned") + " penugasan", 12f, HelpdeskTheme.muted))
            if (i < minOf(people.length(), 8) - 1) {
                performancePanel.addView(HelpdeskTheme.dashedDivider(this), LinearLayout.LayoutParams(-1, dp(2)).apply {
                    topMargin = dp(10)
                    bottomMargin = dp(10)
                })
            } else {
                gap(performancePanel, 12)
            }
        }
        if (people.length() == 0) performancePanel.addView(label("Belum ada teknisi aktif.", 13f, HelpdeskTheme.muted))
        if (session.userRole != "owner") {
            val priorities = data.optJSONArray("priorities") ?: org.json.JSONArray()
            for (i in 0 until priorities.length()) { val p = priorities.getJSONObject(i); performancePanel.addView(label(p.optString("priority").uppercase() + " · " + p.optInt("count") + " tiket aktif", 12f, HelpdeskTheme.muted)) }
        }
        gap(performancePanel, 8); button(performancePanel, "Pantau lokasi tim  ↗", true) { selectTab(TAB_MAP) }
    }
    private fun refreshStaffMap() {
        if (!managerRole || staffMapBusy || android.os.SystemClock.elapsedRealtime() - lastStaffMapRefresh < 15000) return
        val token = session.token ?: return; staffMapBusy = true; lastStaffMapRefresh = android.os.SystemClock.elapsedRealtime()
        lifecycleScope.launch {
            try { ApiClient.getStaffMap(session.serverUrl, token).onSuccess { if (session.token == token) { staffMap?.setData(it); mapSummary.text = "Lokasi terakhir tim · diperbarui " + SimpleDateFormat("HH:mm:ss", Locale.US).format(Date()) } }.onFailure { mapSummary.text = "Lokasi belum dapat diperbarui. Data terakhir tetap ditampilkan." } }
            finally { staffMapBusy = false }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!::swipe.isInitialized || !session.isLoggedIn) return
        dashboardResumed = true
        activeTaskCard.setHostActive(activeTab == 0)
        ContextCompat.registerReceiver(this, updates, IntentFilter().apply {
            addAction(LocationTrackingService.ACTION_LOCATION_UPDATED)
            addAction(OfflineSyncManager.ACTION_SYNC_STATE_CHANGED)
            addAction(NotificationHelper.ACTION_NOTIFICATION_SYNCED)
            addAction(LocationManager.PROVIDERS_CHANGED_ACTION)
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
        staffMap?.onResume()
        ensureService(); refreshTickets(false); refreshRooms(); refreshStaffOverview()
        if (managerRole && activeTab == TAB_MAP) refreshStaffMap()
        val installer = getSharedPreferences("apk_installer", MODE_PRIVATE)
        val installResult = installer.getString("result", "").orEmpty()
        val previousRelease = runCatching { org.json.JSONObject(installer.getString("release", "").orEmpty()) }.getOrNull()
        if (previousRelease != null && configurationAppVersion >= previousRelease.optLong("versionCode", Long.MAX_VALUE)) {
            AlertDialog.Builder(this).setTitle("Pembaruan berhasil").setMessage("HelpDesk " + previousRelease.optString("versionName") + " sudah terpasang.").setPositiveButton("Lanjutkan", null).show()
            lifecycleScope.launch { UpdateReporter.send(this@MainActivity, previousRelease, "installed") }
            installer.edit().clear().apply()
        }
        if (installResult.startsWith("failed:")) {
            val release = runCatching { org.json.JSONObject(installer.getString("release", "").orEmpty()) }.getOrNull()
            AlertDialog.Builder(this).setTitle("Pembaruan gagal").setMessage(installResult.removePrefix("failed:")).setPositiveButton("Mengerti", null).show()
            if (release != null) lifecycleScope.launch { UpdateReporter.send(this@MainActivity, release, "failed", installResult.removePrefix("failed:")) }
            installer.edit().remove("result").apply()
        }
        realtimeJob?.cancel()
        realtimeJob = net.infinityteknik.helpdesk.util.RealtimeUpdates.start(this, session) {
            if (loading) realtimeRefreshPending = true else refreshTickets(false)
            refreshRooms()
            refreshMobileConfiguration(force = true)
        }
        refreshMobileConfiguration(force = true)
        polling?.cancel()
        polling = lifecycleScope.launch {
            var lastDataRefresh = android.os.SystemClock.elapsedRealtime()
            while (isActive) {
                delay(5_000)
                refreshMobileConfiguration()
                val now = android.os.SystemClock.elapsedRealtime()
                if (now - lastDataRefresh >= mobileConfiguration.refreshIntervalSeconds * 1000L) {
                    lastDataRefresh = now
                    refreshTickets(false); if (activeTab == TAB_CHAT) refreshRooms()
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 33 && !preferences.getBoolean("asked_notifications", false)) {
            preferences.edit().putBoolean("asked_notifications", true).apply()
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissionsBusy = true; notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        updateGpsUi()
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("report_completed", false) && ::swipe.isInitialized) {
            ticketFilter = "all"; query = ""; searchInput.setText("")
            allTickets = OfflineSyncManager.getCachedTickets(this)
            selectTab(TAB_TICKETS); render(); refreshTickets(false)
        }
        val cpeQuery = intent.getStringExtra(EXTRA_CPE_QUERY)?.trim().orEmpty()
        if (cpeQuery.isNotEmpty() && ::cpeView.isInitialized) {
            selectTab(TAB_REDAMAN)
            cpeView.setQueryAndSearch(cpeQuery)
        }
    }
    override fun onPause() {
        dashboardResumed = false
        if (::activeTaskCard.isInitialized) activeTaskCard.setHostActive(false)
        staffMap?.onPause()
        configurationRefreshPending = false
        configurationDialog?.dismiss(); configurationDialog = null
        realtimeRefreshPending = false
        realtimeJob?.cancel(); realtimeJob = null
        polling?.cancel(); polling = null
        configurationJob?.cancel(); configurationJob = null
        try { unregisterReceiver(updates) } catch (_: IllegalArgumentException) {}
        super.onPause()
    }
    override fun onDestroy() { staffMap?.destroy(); super.onDestroy() }
    override fun onSaveInstanceState(outState: Bundle) {
        outState.putInt("tab", activeTab); outState.putString("filter", ticketFilter); outState.putString("query", query)
        super.onSaveInstanceState(outState)
    }
}
