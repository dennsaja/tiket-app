package net.infinityteknik.helpdesk.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.*
import com.google.android.material.button.MaterialButton
import net.infinityteknik.helpdesk.data.*
import java.util.Locale

class CpeDiagnosticsView(context: Context) : ScrollView(context) {
    var onSearchRequested: ((query: String, mode: String) -> Unit)? = null
    var onOltSearchRequested: ((query: String, forceRefresh: Boolean) -> Unit)? = null
    var onRefreshDeviceRequested: ((deviceId: String) -> Unit)? = null
    var onOpenLinkedTicket: ((ticket: CpeLinkedTicketData) -> Unit)? = null
    var onRebootRequested: ((device: CpeDeviceData) -> Unit)? = null
    var onEditWanRequested: ((device: CpeDeviceData, iface: CpeWanInterfaceData?) -> Unit)? = null
    var onAddWanRequested: ((device: CpeDeviceData) -> Unit)? = null
    var onEditSsidRequested: ((device: CpeDeviceData, ssid: CpeSsidData) -> Unit)? = null
    var onAddSsidRequested: ((device: CpeDeviceData) -> Unit)? = null

    private val root: LinearLayout
    private val statusPill: TextView
    private val sourceTabs = linkedMapOf<String, Pair<TextView, View>>()
    private val searchPromptLabel: TextView
    private val searchInput: EditText
    private val searchButton: MaterialButton
    private val resetButton: MaterialButton
    private val walkOltButton: MaterialButton
    private val modeScrollRow: HorizontalScrollView
    private val modeChips = linkedMapOf<String, TextView>()
    private val ontStatusChips = linkedMapOf<String, TextView>()
    private val dynamicContainer: LinearLayout

    private var currentSource = "cpe" // "cpe" or "olt"
    private var currentMode = "all"
    private var currentOntFilter = "all" // "all" | "online" | "offline"
    private var currentSection = "optical"
    private var selectedDeviceId: String? = null
    private var latestPayload: CpeLookupPayload? = null
    private var latestOltPayload: OltLookupPayload? = null
    private var isLoading = false
    private var refreshingDeviceId: String? = null

    init {
        isFillViewport = true
        clipToPadding = false
        setPadding(0, 0, 0, dp(96))
        root = HelpdeskTheme.column(context, 16)

        // Header aligned with Web /diagnostics
        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleCol = HelpdeskTheme.column(context)
        titleCol.addView(HelpdeskTheme.text(context, "Cek Redaman & Diagnostik", 20f, HelpdeskTheme.text, bold = true))
        titleCol.addView(
            HelpdeskTheme.text(
                context,
                "Redaman optik, WAN/PPPoE, WiFi SSID, host (GenieACS) & OLT SNMP",
                11.5f,
                HelpdeskTheme.webMuted
            )
        )
        headerRow.addView(titleCol, LinearLayout.LayoutParams(0, -2, 1f))

        statusPill = HelpdeskTheme.pillBadge(
            context,
            "● Memuat",
            HelpdeskTheme.webMuted,
            HelpdeskTheme.webTile,
            HelpdeskTheme.webBorder
        )
        headerRow.addView(statusPill, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
        root.addView(headerRow)
        gap(root, 12)

        // Web-style underline Source Tablist: CPE / GenieACS vs OLT SNMP
        val tabBarWrap = HelpdeskTheme.column(context)
        val sourceRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        listOf(
            "cpe" to "CPE / GenieACS",
            "olt" to "OLT SNMP"
        ).forEach { (key, title) ->
            val tabCell = HelpdeskTheme.column(context).apply {
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    if (currentSource != key) {
                        currentSource = key
                        renderSourceTabs()
                        renderOntStatusChips()
                        if (key == "olt" && latestOltPayload == null) {
                            triggerSearch(forceOltRefresh = false)
                        } else if (key == "cpe" && latestPayload == null) {
                            triggerSearch(forceOltRefresh = false)
                        } else {
                            renderStatusPillForActiveSource()
                            renderContent()
                        }
                    }
                }
            }
            val labelView = HelpdeskTheme.text(context, title, 12.5f, HelpdeskTheme.text, bold = true).apply {
                gravity = Gravity.CENTER
                minHeight = dp(40)
                setPadding(dp(8), 0, dp(8), 0)
            }
            val underline = View(context).apply {
                setBackgroundColor(HelpdeskTheme.webBlueText)
            }
            tabCell.addView(labelView, LinearLayout.LayoutParams(-1, -2))
            tabCell.addView(underline, LinearLayout.LayoutParams(-1, dp(2)))
            sourceTabs[key] = labelView to underline
            sourceRow.addView(tabCell, LinearLayout.LayoutParams(0, -2, 1f))
        }
        tabBarWrap.addView(sourceRow)
        val tabDivider = View(context).apply { setBackgroundColor(HelpdeskTheme.webBorder) }
        tabBarWrap.addView(tabDivider, LinearLayout.LayoutParams(-1, dp(1)))
        root.addView(tabBarWrap)
        gap(root, 12)

        // Search Panel aligned with Web <search> card
        val searchPanel = webPanel(14)
        searchPromptLabel = HelpdeskTheme.text(
            context,
            "Cari Client berdasarkan Akun PPPoE, IP WAN, atau SN ONT",
            12f,
            HelpdeskTheme.text,
            true
        )
        searchPanel.addView(searchPromptLabel)
        gap(searchPanel, 8)

        searchInput = EditText(context).apply {
            hint = "Contoh: user.pppoe, 103.x.x.x, atau ZTEGC..."
            textSize = 13f
            typeface = Typeface.create("sans-serif", Typeface.NORMAL)
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.webMuted)
            background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 99, HelpdeskTheme.webBorder)
            setPadding(dp(16), 0, dp(16), 0)
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            contentDescription = "Cari PPPoE client, IP WAN, atau SN ONU"
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                    triggerSearch(false)
                    true
                } else false
            }
        }
        searchPanel.addView(searchInput, LinearLayout.LayoutParams(-1, dp(44)))
        gap(searchPanel, 10)

        // Mode Filter Chips (CPE mode)
        val modeRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        modeRow.addView(
            HelpdeskTheme.text(context, "Mode:", 11f, HelpdeskTheme.webMuted, true).apply {
                setPadding(0, 0, dp(6), 0)
            }
        )
        listOf(
            "all" to "Semua",
            "pppoe" to "PPPoE Client",
            "wan" to "IP WAN",
            "serial" to "SN ONT"
        ).forEach { (key, title) ->
            val chip = HelpdeskTheme.text(context, title, 11.5f).apply {
                gravity = Gravity.CENTER
                minHeight = dp(32)
                setPadding(dp(12), 0, dp(12), 0)
                isFocusable = true
                setOnClickListener {
                    currentMode = key
                    renderModeChips()
                }
            }
            modeChips[key] = chip
            modeRow.addView(chip, LinearLayout.LayoutParams(-2, dp(32)).apply { marginEnd = dp(6) })
        }
        modeScrollRow = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            addView(modeRow)
        }
        searchPanel.addView(modeScrollRow)
        gap(searchPanel, 8)

        // Online / Offline ONT Status Filter Chips (applies to both CPE and OLT!)
        val statusFilterRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        statusFilterRow.addView(
            HelpdeskTheme.text(context, "Status ONT:", 11f, HelpdeskTheme.webMuted, true).apply {
                setPadding(0, 0, dp(6), 0)
            }
        )
        listOf(
            "all" to "Semua",
            "online" to "Online",
            "offline" to "Offline"
        ).forEach { (key, title) ->
            val chip = HelpdeskTheme.text(context, title, 11.5f).apply {
                gravity = Gravity.CENTER
                minHeight = dp(32)
                setPadding(dp(12), 0, dp(12), 0)
                isFocusable = true
                setOnClickListener {
                    currentOntFilter = key
                    renderOntStatusChips()
                    renderContent()
                }
            }
            ontStatusChips[key] = chip
            statusFilterRow.addView(chip, LinearLayout.LayoutParams(-2, dp(32)).apply { marginEnd = dp(6) })
        }
        searchPanel.addView(
            HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                addView(statusFilterRow)
            }
        )
        gap(searchPanel, 12)

        val btnRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        searchButton = webButton("Cek Client", primary = true) { triggerSearch(false) }
        walkOltButton = webButton("Walk OLT", primary = false) { triggerSearch(true) }
        resetButton = webButton("Reset", primary = false) {
            searchInput.setText("")
            currentOntFilter = "all"
            renderOntStatusChips()
            triggerSearch(false)
        }
        btnRow.addView(searchButton, LinearLayout.LayoutParams(0, dp(42), 1f))
        btnRow.addView(
            walkOltButton,
            LinearLayout.LayoutParams(-2, dp(42)).apply { marginStart = dp(8) }
        )
        btnRow.addView(
            resetButton,
            LinearLayout.LayoutParams(-2, dp(42)).apply { marginStart = dp(8) }
        )
        searchPanel.addView(btnRow)
        root.addView(searchPanel)
        gap(root, 12)

        dynamicContainer = HelpdeskTheme.column(context)
        root.addView(dynamicContainer)

        addView(root)
        renderSourceTabs()
        renderModeChips()
        renderOntStatusChips()
        renderContent()
    }

    fun setQueryAndSearch(query: String) {
        searchInput.setText(query)
        triggerSearch(false)
    }

    fun getCurrentSource(): String = currentSource
    fun getCurrentQuery(): String = searchInput.text?.toString()?.trim().orEmpty()
    fun getCurrentMode(): String = currentMode

    fun setLoadingState(loading: Boolean) {
        isLoading = loading
        searchButton.isEnabled = !loading
        walkOltButton.isEnabled = !loading
        renderContent()
    }

    fun setRefreshingDevice(deviceId: String?) {
        refreshingDeviceId = deviceId
        renderContent()
    }

    fun bindPayload(payload: CpeLookupPayload) {
        latestPayload = payload
        isLoading = false
        searchButton.isEnabled = true
        walkOltButton.isEnabled = true
        if (payload.devices.isNotEmpty()) {
            if (selectedDeviceId == null || payload.devices.none { it.deviceId == selectedDeviceId }) {
                selectedDeviceId = payload.devices.first().deviceId
            }
        } else {
            selectedDeviceId = null
        }
        renderStatusPillForActiveSource()
        renderOntStatusChips()
        renderContent()
    }

    fun bindOltPayload(payload: OltLookupPayload) {
        latestOltPayload = payload
        isLoading = false
        searchButton.isEnabled = true
        walkOltButton.isEnabled = true
        renderStatusPillForActiveSource()
        renderOntStatusChips()
        renderContent()
    }

    fun updateSingleDevice(device: CpeDeviceData) {
        val current = latestPayload ?: return
        val updatedList = current.devices.map { if (it.deviceId == device.deviceId) device else it }
        latestPayload = current.copy(devices = updatedList)
        selectedDeviceId = device.deviceId
        refreshingDeviceId = null
        renderOntStatusChips()
        renderContent()
    }

    fun showError(errorMsg: String) {
        isLoading = false
        refreshingDeviceId = null
        searchButton.isEnabled = true
        walkOltButton.isEnabled = true
        dynamicContainer.removeAllViews()
        val errPanel = webPanel(14).apply {
            background = HelpdeskTheme.shape(context, HelpdeskTheme.webRedBg, 14, HelpdeskTheme.webRedBorder)
        }
        errPanel.addView(HelpdeskTheme.text(context, "Belum dapat memuat diagnostik", 13f, HelpdeskTheme.webRed, true))
        gap(errPanel, 4)
        errPanel.addView(HelpdeskTheme.text(context, errorMsg, 12f, HelpdeskTheme.text))
        dynamicContainer.addView(errPanel)
    }

    fun triggerSearch(forceOltRefresh: Boolean = false) {
        hideKeyboard()
        val q = getCurrentQuery()
        if (currentSource == "olt") {
            onOltSearchRequested?.invoke(q, forceOltRefresh)
        } else {
            onSearchRequested?.invoke(q, currentMode)
        }
    }

    private fun hideKeyboard() {
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(searchInput.windowToken, 0)
    }

    private fun dp(value: Int) = HelpdeskTheme.dp(context, value)
    private fun gap(parent: LinearLayout, size: Int = 10) {
        parent.addView(View(context), LinearLayout.LayoutParams(1, dp(size)))
    }
    private fun webPanel(padding: Int = 14) = HelpdeskTheme.column(context, padding).apply {
        background = HelpdeskTheme.shape(context, HelpdeskTheme.webCard, 22, HelpdeskTheme.webBorder)
    }
    private fun webButton(label: String, primary: Boolean, onClick: () -> Unit) = MaterialButton(context).apply {
        text = label
        textSize = 12.5f
        letterSpacing = 0f
        isAllCaps = false
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        minHeight = dp(42)
        insetTop = 0
        insetBottom = 0
        cornerRadius = dp(99)
        setTextColor(if (primary) Color.WHITE else HelpdeskTheme.crimson)
        backgroundTintList = ColorStateList.valueOf(if (primary) HelpdeskTheme.crimson else HelpdeskTheme.webCard)
        strokeWidth = if (primary) 0 else dp(1)
        strokeColor = ColorStateList.valueOf(if (primary) Color.TRANSPARENT else HelpdeskTheme.crimson)
        setOnClickListener { onClick() }
        HelpdeskTheme.interactive(this)
    }

    private fun renderSourceTabs() {
        sourceTabs.forEach { (key, pair) ->
            val (labelView, underline) = pair
            val active = key == currentSource
            (labelView.parent as? View)?.setBackgroundColor(if (active) HelpdeskTheme.crimsonSoft else Color.TRANSPARENT)
            labelView.setTextColor(if (active) HelpdeskTheme.crimson else HelpdeskTheme.webMuted)
            underline.setBackgroundColor(HelpdeskTheme.crimson)
            underline.visibility = if (active) View.VISIBLE else View.INVISIBLE
        }
        if (currentSource == "olt") {
            searchPromptLabel.text = "Cari ONU di OLT (SN ONT, MAC, Nama ONU, Port PON, PPPoE)"
            searchInput.hint = "Contoh: ZTEGC123456, HWTC..., budi, atau GPON 0/1/1"
            searchButton.text = "Cek ONU"
            modeScrollRow.visibility = View.GONE
            walkOltButton.visibility = View.VISIBLE
        } else {
            searchPromptLabel.text = "Cari Client berdasarkan Akun PPPoE, IP WAN, atau SN ONT"
            searchInput.hint = "Contoh: user.pppoe, 103.x.x.x, atau ZTEGC..."
            searchButton.text = "Cek Client"
            modeScrollRow.visibility = View.VISIBLE
            walkOltButton.visibility = View.GONE
        }
    }

    private fun renderModeChips() {
        modeChips.forEach { (key, chip) ->
            val active = key == currentMode
            chip.background = HelpdeskTheme.shape(
                context,
                if (active) HelpdeskTheme.navy else HelpdeskTheme.webCard,
                99,
                if (active) HelpdeskTheme.navy else HelpdeskTheme.webBorder
            )
            chip.setTextColor(if (active) Color.WHITE else HelpdeskTheme.text)
            chip.typeface = Typeface.create(if (active) "sans-serif-medium" else "sans-serif", Typeface.NORMAL)
            chip.isSelected = active
        }
    }

    private fun renderOntStatusChips() {
        val total: Int
        val onlineCount: Int
        val offlineCount: Int
        if (currentSource == "olt") {
            val list = latestOltPayload?.onus.orEmpty()
            total = list.size
            onlineCount = list.count { it.status == "online" }
            offlineCount = total - onlineCount
        } else {
            val list = latestPayload?.devices.orEmpty()
            total = list.size
            onlineCount = list.count { it.online }
            offlineCount = total - onlineCount
        }

        val labels = mapOf(
            "all" to if (total > 0) "Semua ($total)" else "Semua",
            "online" to if (total > 0) "Online ($onlineCount)" else "Online",
            "offline" to if (total > 0) "Offline ($offlineCount)" else "Offline"
        )
        ontStatusChips.forEach { (key, chip) ->
            val active = key == currentOntFilter
            chip.text = labels[key] ?: key
            val activeFill = when (key) {
                "online" -> Color.rgb(5, 150, 105)
                "offline" -> HelpdeskTheme.crimson
                else -> HelpdeskTheme.navy
            }
            chip.background = HelpdeskTheme.shape(
                context,
                if (active) activeFill else HelpdeskTheme.webCard,
                99,
                if (active) activeFill else HelpdeskTheme.webBorder
            )
            chip.setTextColor(if (active) Color.WHITE else HelpdeskTheme.text)
            chip.typeface = Typeface.create(if (active) "sans-serif-medium" else "sans-serif", Typeface.NORMAL)
            chip.isSelected = active
        }
    }

    private fun renderStatusPillForActiveSource() {
        if (currentSource == "olt") {
            val olt = latestOltPayload
            if (olt == null) {
                statusPill.text = "● Memuat"
                statusPill.setTextColor(HelpdeskTheme.webMuted)
                statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 99, HelpdeskTheme.webBorder)
                return
            }
            val anyReachable = olt.systemStatuses.any { it.reachable }
            when {
                !olt.configured -> {
                    statusPill.text = "● OLT Belum Set"
                    statusPill.setTextColor(HelpdeskTheme.webAmber)
                    statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webAmberBg, 99, HelpdeskTheme.webAmberBorder)
                }
                anyReachable -> {
                    statusPill.text = "● SNMP Aktif"
                    statusPill.setTextColor(HelpdeskTheme.webGreen)
                    statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webGreenBg, 99, HelpdeskTheme.webGreenBorder)
                }
                else -> {
                    statusPill.text = "● OLT Timeout"
                    statusPill.setTextColor(HelpdeskTheme.webRed)
                    statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webRedBg, 99, HelpdeskTheme.webRedBorder)
                }
            }
            return
        }

        val conn = latestPayload?.connection
        if (conn == null) {
            statusPill.text = "● Memuat"
            statusPill.setTextColor(HelpdeskTheme.webMuted)
            statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 99, HelpdeskTheme.webBorder)
            return
        }
        when {
            conn.configured && conn.reachable -> {
                statusPill.text = "● GenieACS Aktif"
                statusPill.setTextColor(HelpdeskTheme.webGreen)
                statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webGreenBg, 99, HelpdeskTheme.webGreenBorder)
            }
            conn.configured -> {
                statusPill.text = "● GenieACS Offline"
                statusPill.setTextColor(HelpdeskTheme.webRed)
                statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webRedBg, 99, HelpdeskTheme.webRedBorder)
            }
            else -> {
                statusPill.text = "● Siap GenieACS"
                statusPill.setTextColor(HelpdeskTheme.webAmber)
                statusPill.background = HelpdeskTheme.shape(context, HelpdeskTheme.webAmberBg, 99, HelpdeskTheme.webAmberBorder)
            }
        }
    }

    private fun renderContent() {
        resetButton.visibility = if (getCurrentQuery().isNotEmpty() || currentOntFilter != "all") View.VISIBLE else View.GONE
        dynamicContainer.removeAllViews()

        if (currentSource == "olt") {
            renderOltContent()
            return
        }

        if (isLoading && latestPayload == null) {
            val loadingCard = webPanel(22)
            loadingCard.gravity = Gravity.CENTER
            loadingCard.addView(ProgressBar(context))
            gap(loadingCard, 10)
            loadingCard.addView(
                HelpdeskTheme.text(context, "Memeriksa data perangkat client...", 12f, HelpdeskTheme.webMuted)
            )
            dynamicContainer.addView(loadingCard)
            return
        }

        val payload = latestPayload
        if (payload != null && !payload.connection.configured) {
            val standbyBanner = webPanel(14).apply {
                background = HelpdeskTheme.shape(context, HelpdeskTheme.webAmberBg, 14, HelpdeskTheme.webAmberBorder)
            }
            standbyBanner.addView(
                HelpdeskTheme.text(
                    context,
                    "Modul Diagnostik Client Siap Dihubungkan ke GenieACS",
                    12.5f,
                    HelpdeskTheme.webAmber,
                    true
                )
            )
            gap(standbyBanner, 4)
            standbyBanner.addView(
                HelpdeskTheme.text(
                    context,
                    "Panel Redaman Optik, WAN/PPPoE, WiFi SSID, dan Perangkat Terhubung siap digunakan. Hubungkan URL GenieACS NBI via Pengaturan di Web, atau pakai tab OLT SNMP di atas.",
                    11.5f,
                    HelpdeskTheme.text
                )
            )
            dynamicContainer.addView(standbyBanner)
            gap(dynamicContainer, 12)
        } else if (payload != null && payload.connection.configured && !payload.connection.reachable) {
            val warnBanner = webPanel(14).apply {
                background = HelpdeskTheme.shape(context, HelpdeskTheme.webRedBg, 14, HelpdeskTheme.webRedBorder)
            }
            warnBanner.addView(HelpdeskTheme.text(context, "Server GenieACS Tidak Dapat Dihubungi", 12.5f, HelpdeskTheme.webRed, true))
            gap(warnBanner, 4)
            warnBanner.addView(HelpdeskTheme.text(context, payload.connection.message, 11.5f, HelpdeskTheme.text))
            dynamicContainer.addView(warnBanner)
            gap(dynamicContainer, 12)
        }

        // Matched HelpDesk Tickets
        if (payload != null && payload.matchedTickets.isNotEmpty()) {
            val ticketBox = webPanel(14)
            ticketBox.addView(
                HelpdeskTheme.text(
                    context,
                    "TIKET HELPDESK TERKAIT (${payload.matchedTickets.size})",
                    11f,
                    HelpdeskTheme.webMuted,
                    true
                ).apply { letterSpacing = 0.05f }
            )
            gap(ticketBox, 8)
            payload.matchedTickets.take(4).forEachIndexed { idx, t ->
                val item = HelpdeskTheme.column(context, 12).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 10, HelpdeskTheme.webBorder)
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { onOpenLinkedTicket?.invoke(t) }
                }
                item.addView(HelpdeskTheme.text(context, "#${t.ticketNumber} · ${t.title}", 12.5f, bold = true))
                val meta = listOfNotNull(
                    t.reporterName,
                    t.pppoeAccount?.let { "PPPoE: $it" },
                    t.ontSerialNumber?.let { "SN: $it" }
                ).joinToString(" · ")
                if (meta.isNotBlank()) {
                    gap(item, 4)
                    item.addView(HelpdeskTheme.mono(context, meta, 11f, HelpdeskTheme.webMuted))
                }
                ticketBox.addView(item)
                if (idx < minOf(payload.matchedTickets.size, 4) - 1) gap(ticketBox, 8)
            }
            dynamicContainer.addView(ticketBox)
            gap(dynamicContainer, 12)
        }

        val allDevices = payload?.devices.orEmpty()
        val devices = when (currentOntFilter) {
            "online" -> allDevices.filter { it.online }
            "offline" -> allDevices.filter { !it.online }
            else -> allDevices
        }

        val selected = devices.firstOrNull { it.deviceId == selectedDeviceId } ?: devices.firstOrNull()

        if (selected == null) {
            renderStandbyCards(payload, allDevices.size)
            return
        }

        // Device Selector Cards if multiple devices found
        if (devices.size > 1) {
            dynamicContainer.addView(
                HelpdeskTheme.text(
                    context,
                    "DAFTAR PERANGKAT ONT (${devices.size})",
                    11f,
                    HelpdeskTheme.webMuted,
                    true
                ).apply { letterSpacing = 0.05f }
            )
            gap(dynamicContainer, 8)
            val devRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
            devices.forEach { dev ->
                val active = dev.deviceId == selected.deviceId
                val labelText = dev.wan.pppoeUsername ?: dev.serialNumber ?: dev.deviceId
                val devCard = HelpdeskTheme.column(context, 12).apply {
                    background = HelpdeskTheme.shape(
                        context,
                        if (active) HelpdeskTheme.crimsonSoft else HelpdeskTheme.webCard,
                        16,
                        if (active) HelpdeskTheme.crimson else HelpdeskTheme.webBorder
                    )
                    isClickable = true
                    isFocusable = true
                    setOnClickListener {
                        selectedDeviceId = dev.deviceId
                        renderContent()
                    }
                }
                val topRow = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                topRow.addView(
                    HelpdeskTheme.mono(context, labelText, 12f, HelpdeskTheme.text, true).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    },
                    LinearLayout.LayoutParams(dp(150), -2)
                )
                topRow.addView(
                    HelpdeskTheme.pillBadge(
                        context,
                        if (dev.online) "● Online" else "● Offline",
                        if (dev.online) HelpdeskTheme.webGreen else HelpdeskTheme.webMuted,
                        if (dev.online) HelpdeskTheme.webGreenBg else HelpdeskTheme.webTile,
                        if (dev.online) HelpdeskTheme.webGreenBorder else HelpdeskTheme.webBorder
                    ).apply { textSize = 9.5f },
                    LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) }
                )
                devCard.addView(topRow)
                gap(devCard, 4)
                val rxStr = dev.optical.rxPowerDbm?.let { "$it dBm" } ?: "—"
                devCard.addView(
                    HelpdeskTheme.mono(
                        context,
                        "WAN: ${dev.wan.ipv4 ?: "—"} · RX: $rxStr",
                        10.5f,
                        HelpdeskTheme.webMuted
                    )
                )
                devRow.addView(devCard, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(8) })
            }
            dynamicContainer.addView(
                HorizontalScrollView(context).apply {
                    isHorizontalScrollBarEnabled = false
                    addView(devRow)
                }
            )
            gap(dynamicContainer, 12)
        }

        // Top Summary Banner (exact Web parity: monospace title, dot badges, 4 KPI tiles)
        val hero = webPanel(16)
        val titleLine = HelpdeskTheme.mono(
            context,
            selected.wan.pppoeUsername ?: selected.serialNumber ?: selected.deviceId,
            17f,
            HelpdeskTheme.text,
            true
        )
        hero.addView(titleLine)
        gap(hero, 6)

        val badgeRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        badgeRow.addView(
            HelpdeskTheme.pillBadge(
                context,
                if (selected.online) "● ONT Online" else "● ONT Offline",
                if (selected.online) HelpdeskTheme.webGreen else HelpdeskTheme.webMuted,
                if (selected.online) HelpdeskTheme.webGreenBg else HelpdeskTheme.webTile,
                if (selected.online) HelpdeskTheme.webGreenBorder else HelpdeskTheme.webBorder
            )
        )
        val (optText, optBg, optBorder) = opticalBadgeColors(selected.optical.health)
        badgeRow.addView(
            HelpdeskTheme.pillBadge(context, selected.optical.healthLabel, optText, optBg, optBorder),
            LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) }
        )
        hero.addView(badgeRow)
        gap(hero, 6)

        val hwSubtitle = listOfNotNull(
            selected.manufacturer,
            selected.model,
            selected.ponMode?.let { "Mode: $it" },
            selected.serialNumber?.let { "SN: $it" }
        ).joinToString(" · ").ifBlank { selected.deviceId }
        hero.addView(HelpdeskTheme.text(context, hwSubtitle, 11.5f, HelpdeskTheme.webMuted))
        gap(hero, 12)

        // 2x2 Key KPI Summary Tiles (matching Web's 4 KPI tiles)
        val ssidNames = selected.ssids.filter { it.enabled }.joinToString(", ") { it.ssid }.ifBlank { "—" }
        val activeHostCount = maxOf(
            selected.connectedDevices.count { it.active },
            selected.activeDevicesCount ?: 0
        )
        val rxTileVal = selected.optical.rxPowerDbm?.let { "$it dBm" } ?: "—"
        addMetricGrid(
            hero,
            listOf(
                Triple("Redaman RX ONT", rxTileVal, optText),
                Triple("IP WAN Aktif", selected.wan.ipv4 ?: "—", HelpdeskTheme.text),
                Triple("SSID Aktif", ssidNames, HelpdeskTheme.text),
                Triple("Perangkat Terhubung", "$activeHostCount aktif", HelpdeskTheme.text)
            )
        )
        gap(hero, 12)

        val isRefreshingThis = refreshingDeviceId == selected.deviceId
        val actionBtnRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val refreshBtn = webButton(
            if (isRefreshingThis) "Sinkronkan..." else "Refresh Live ONT",
            primary = false
        ) {
            if (!isRefreshingThis) onRefreshDeviceRequested?.invoke(selected.deviceId)
        }.apply { isEnabled = !isRefreshingThis }
        val rebootBtn = MaterialButton(context).apply {
            text = "Reboot ONU"
            textSize = 12.5f
            letterSpacing = 0f
            isAllCaps = false
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            minHeight = dp(42)
            insetTop = 0
            insetBottom = 0
            cornerRadius = dp(99)
            setTextColor(HelpdeskTheme.crimson)
            backgroundTintList = ColorStateList.valueOf(HelpdeskTheme.crimsonSoft)
            strokeWidth = dp(1)
            strokeColor = ColorStateList.valueOf(HelpdeskTheme.crimsonBorder)
            setOnClickListener { onRebootRequested?.invoke(selected) }
            HelpdeskTheme.interactive(this)
        }
        actionBtnRow.addView(refreshBtn, LinearLayout.LayoutParams(0, dp(42), 1.3f))
        actionBtnRow.addView(rebootBtn, LinearLayout.LayoutParams(0, dp(42), 1f).apply { marginStart = dp(8) })
        hero.addView(actionBtnRow)

        val snOrPppoe = selected.serialNumber ?: selected.wan.pppoeUsername
        if (!snOrPppoe.isNullOrBlank()) {
            gap(hero, 8)
            val checkOltBtn = webButton("Cek via OLT SNMP  ↗", primary = false) {
                currentSource = "olt"
                renderSourceTabs()
                renderOntStatusChips()
                searchInput.setText(snOrPppoe)
                triggerSearch(false)
            }
            hero.addView(checkOltBtn, LinearLayout.LayoutParams(-1, dp(42)))
        }

        dynamicContainer.addView(hero)
        gap(dynamicContainer, 12)

        // Detail Section Tabs matching Web detailTabs underline style
        val detailCard = webPanel(0)
        val secRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 0, Color.TRANSPARENT)
        }
        listOf(
            "optical" to "Redaman Optik",
            "wan" to "WAN & PPPoE (${selected.wan.interfaces.size})",
            "ssid" to "WiFi & SSID (${selected.ssids.size})",
            "devices" to "Perangkat (${selected.connectedDevices.size})"
        ).forEach { (secKey, secTitle) ->
            val active = currentSection == secKey
            val tabWrap = HelpdeskTheme.column(context).apply {
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    currentSection = secKey
                    renderContent()
                }
            }
            tabWrap.addView(
                HelpdeskTheme.text(
                    context,
                    secTitle,
                    11.5f,
                    if (active) HelpdeskTheme.webBlueText else HelpdeskTheme.webMuted,
                    true
                ).apply {
                    gravity = Gravity.CENTER
                    setPadding(dp(12), dp(11), dp(12), dp(9))
                }
            )
            tabWrap.addView(
                View(context).apply {
                    setBackgroundColor(HelpdeskTheme.webBlueText)
                    visibility = if (active) View.VISIBLE else View.INVISIBLE
                },
                LinearLayout.LayoutParams(-1, dp(2))
            )
            secRow.addView(tabWrap, LinearLayout.LayoutParams(-2, -2))
        }
        detailCard.addView(
            HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                addView(secRow)
            }
        )
        detailCard.addView(View(context).apply { setBackgroundColor(HelpdeskTheme.webBorder) }, LinearLayout.LayoutParams(-1, dp(1)))

        val detailBody = HelpdeskTheme.column(context, 14)
        when (currentSection) {
            "wan" -> renderWanBody(detailBody, selected)
            "ssid" -> renderSsidBody(detailBody, selected)
            "devices" -> renderConnectedDevicesBody(detailBody, selected)
            else -> renderOpticalBody(detailBody, selected)
        }
        detailCard.addView(detailBody)
        dynamicContainer.addView(detailCard)
        gap(dynamicContainer, 12)
    }

    private fun renderOpticalBody(container: LinearLayout, dev: CpeDeviceData) {
        val gaugeBox = HelpdeskTheme.column(context, 12).apply {
            background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 12, HelpdeskTheme.webBorder)
        }
        val topRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        topRow.addView(
            HelpdeskTheme.text(context, "Indikator Sinyal Optik (RX ONT)", 12f, HelpdeskTheme.text, true),
            LinearLayout.LayoutParams(0, -2, 1f)
        )
        val (optText, optBg, optBorder) = opticalBadgeColors(dev.optical.health)
        topRow.addView(HelpdeskTheme.pillBadge(context, dev.optical.healthLabel, optText, optBg, optBorder))
        gaugeBox.addView(topRow)
        gap(gaugeBox, 4)
        gaugeBox.addView(
            HelpdeskTheme.text(context, "Standar normal FTTH: -8.0 dBm s/d -25.0 dBm", 11f, HelpdeskTheme.webMuted)
        )
        gap(gaugeBox, 8)
        val rxPct = dev.optical.rxPowerDbm?.let { (((it - -32.0) / (-8.0 - -32.0)) * 100.0).toInt().coerceIn(4, 100) } ?: 0
        val gauge = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = rxPct
            progressTintList = ColorStateList.valueOf(optText)
            progressBackgroundTintList = ColorStateList.valueOf(HelpdeskTheme.webBorder)
        }
        gaugeBox.addView(gauge, LinearLayout.LayoutParams(-1, dp(10)))
        container.addView(gaugeBox)
        gap(container, 12)

        addMetricGrid(
            container,
            listOf(
                Triple("RX Power (ONT)", dev.optical.rxPowerDbm?.let { "$it dBm" } ?: "Belum tersedia", optText),
                Triple("TX Power (ONT)", dev.optical.txPowerDbm?.let { "$it dBm" } ?: "—", HelpdeskTheme.text),
                Triple("OLT RX Power", dev.optical.oltRxPowerDbm?.let { "$it dBm" } ?: "—", HelpdeskTheme.text),
                Triple("Suhu Transceiver", dev.optical.temperatureC?.let { "$it °C" } ?: "—", HelpdeskTheme.text),
                Triple("Tegangan Optik", dev.optical.voltageV?.let { "$it V" } ?: "—", HelpdeskTheme.text),
                Triple("Uptime Perangkat", formatDuration(dev.uptimeSeconds), HelpdeskTheme.text)
            )
        )
    }

    private fun renderWanBody(container: LinearLayout, dev: CpeDeviceData) {
        addKeyValueRow(container, "Username PPPoE", dev.wan.pppoeUsername ?: "—", copyable = dev.wan.pppoeUsername != null, mono = true)
        addKeyValueRow(container, "Alamat IPv4 WAN", dev.wan.ipv4 ?: "—", copyable = dev.wan.ipv4 != null, mono = true)
        addKeyValueRow(
            container,
            "Status & Mode WAN",
            listOfNotNull(dev.wan.connectionType, dev.wan.status).joinToString(" · ").ifBlank { "—" }
        )
        addKeyValueRow(
            container,
            "VLAN ID / MAC WAN",
            listOfNotNull(dev.wan.vlanId?.let { "VLAN $it" }, dev.wan.macAddress).joinToString(" · ").ifBlank { "—" },
            mono = true
        )
        addKeyValueRow(container, "Gateway", dev.wan.gateway ?: "—", mono = true)
        addKeyValueRow(container, "DNS Server", dev.wan.dnsServers ?: "—", mono = true)
        addKeyValueRow(container, "Uptime Sesi WAN", formatDuration(dev.wan.uptimeSeconds), mono = true)

        gap(container, 10)
        val wanActionRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val addWanBtn = webButton("+ Tambah WAN", primary = true) {
            onAddWanRequested?.invoke(dev)
        }
        wanActionRow.addView(addWanBtn, LinearLayout.LayoutParams(0, dp(40), 1f))
        if (dev.wan.interfaces.isEmpty()) {
            val editPrimaryBtn = webButton("Edit WAN", primary = false) {
                onEditWanRequested?.invoke(dev, null)
            }
            wanActionRow.addView(editPrimaryBtn, LinearLayout.LayoutParams(0, dp(40), 1f).apply { marginStart = dp(8) })
        }
        container.addView(wanActionRow)

        if (dev.wan.interfaces.isNotEmpty()) {
            gap(container, 10)
            container.addView(HelpdeskTheme.text(context, "Daftar Interface WAN (${dev.wan.interfaces.size})", 11.5f, HelpdeskTheme.webMuted, true))
            gap(container, 6)
            dev.wan.interfaces.forEach { iface ->
                val sub = HelpdeskTheme.column(context, 10).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 10, HelpdeskTheme.webBorder)
                }
                val topRow = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                topRow.addView(
                    HelpdeskTheme.text(context, "${iface.name} · ${iface.connectionType} · ${iface.status}", 12f, bold = true),
                    LinearLayout.LayoutParams(0, -2, 1f)
                )
                val editIfaceChip = HelpdeskTheme.pillBadge(
                    context,
                    "Edit",
                    HelpdeskTheme.crimson,
                    HelpdeskTheme.webCard,
                    HelpdeskTheme.crimson
                ).apply {
                    setOnClickListener { onEditWanRequested?.invoke(dev, iface) }
                }
                topRow.addView(editIfaceChip, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
                sub.addView(topRow)
                val detail = listOfNotNull(
                    iface.pppoeUsername?.let { "User: $it" },
                    iface.ipv4?.let { "IP: $it" },
                    iface.vlanId?.let { "VLAN $it" }
                ).joinToString(" · ").ifBlank { "Tanpa IP publik" }
                sub.addView(HelpdeskTheme.mono(context, detail, 11f, HelpdeskTheme.webMuted))
                container.addView(sub, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
            }
        }
    }

    private fun renderSsidBody(container: LinearLayout, dev: CpeDeviceData) {
        val addSsidBtn = webButton("+ Tambah / Aktifkan SSID", primary = true) {
            onAddSsidRequested?.invoke(dev)
        }
        container.addView(addSsidBtn, LinearLayout.LayoutParams(-1, dp(40)))
        gap(container, 10)

        if (dev.ssids.isEmpty()) {
            container.addView(
                HelpdeskTheme.text(
                    context,
                    "Data SSID belum terbaca dari perangkat. Ketuk Refresh Live ONT untuk menarik data WiFi.",
                    12f,
                    HelpdeskTheme.webMuted
                )
            )
            return
        }
        dev.ssids.forEachIndexed { idx, wlan ->
            val box = HelpdeskTheme.column(context, 12).apply {
                background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 12, HelpdeskTheme.webBorder)
            }
            val top = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            top.addView(
                HelpdeskTheme.mono(context, wlan.ssid, 13.5f, HelpdeskTheme.text, bold = true),
                LinearLayout.LayoutParams(0, -2, 1f)
            )
            top.addView(
                HelpdeskTheme.pillBadge(
                    context,
                    "${wlan.band} · " + if (wlan.enabled) "Aktif" else "Nonaktif",
                    if (wlan.enabled) HelpdeskTheme.webGreen else HelpdeskTheme.webMuted,
                    if (wlan.enabled) HelpdeskTheme.webGreenBg else HelpdeskTheme.webCard,
                    if (wlan.enabled) HelpdeskTheme.webGreenBorder else HelpdeskTheme.webBorder
                )
            )
            top.addView(
                HelpdeskTheme.pillBadge(
                    context,
                    "Edit",
                    HelpdeskTheme.crimson,
                    HelpdeskTheme.webCard,
                    HelpdeskTheme.crimson
                ).apply {
                    setOnClickListener { onEditSsidRequested?.invoke(dev, wlan) }
                },
                LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(6) }
            )
            box.addView(top)
            gap(box, 6)
            val meta = listOfNotNull(
                "${wlan.associatedCount} klien",
                wlan.channel?.let { "Ch $it" },
                wlan.securityMode,
                wlan.bssid
            ).joinToString(" · ")
            box.addView(HelpdeskTheme.mono(context, meta, 11f, HelpdeskTheme.webMuted))
            container.addView(box)
            if (idx < dev.ssids.size - 1) {
                container.addView(HelpdeskTheme.dashedDivider(context), LinearLayout.LayoutParams(-1, dp(2)).apply {
                    topMargin = dp(8)
                    bottomMargin = dp(8)
                })
            }
        }
    }

    private fun renderConnectedDevicesBody(container: LinearLayout, dev: CpeDeviceData) {
        if (dev.connectedDevices.isEmpty()) {
            container.addView(
                HelpdeskTheme.text(
                    context,
                    "Belum ada perangkat WiFi/LAN yang tercatat pada tabel host ONT.",
                    12f,
                    HelpdeskTheme.webMuted
                )
            )
            return
        }
        dev.connectedDevices.forEachIndexed { idx, host ->
            val box = HelpdeskTheme.column(context, 12).apply {
                background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 12, HelpdeskTheme.webBorder)
            }
            val top = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            top.addView(
                HelpdeskTheme.text(context, host.hostName, 13f, bold = true),
                LinearLayout.LayoutParams(0, -2, 1f)
            )
            top.addView(
                HelpdeskTheme.pillBadge(
                    context,
                    if (host.active) "● ${host.interfaceType}" else host.interfaceType,
                    if (host.active) HelpdeskTheme.webGreen else HelpdeskTheme.webMuted,
                    if (host.active) HelpdeskTheme.webGreenBg else HelpdeskTheme.webCard,
                    if (host.active) HelpdeskTheme.webGreenBorder else HelpdeskTheme.webBorder
                )
            )
            box.addView(top)
            gap(box, 4)
            val details = listOfNotNull(
                host.ipAddress?.let { "IP: $it" },
                host.macAddress?.let { "MAC: $it" },
                host.rssiDbm?.let { "Sinyal: $it dBm" },
                if (host.active) "Aktif" else "Tidak aktif"
            ).joinToString(" · ")
            box.addView(HelpdeskTheme.mono(context, details, 11f, HelpdeskTheme.webMuted))
            container.addView(box)
            if (idx < dev.connectedDevices.size - 1) gap(container, 8)
        }
    }

    private fun renderOltContent() {
        if (isLoading && latestOltPayload == null) {
            val loadingCard = webPanel(22)
            loadingCard.gravity = Gravity.CENTER
            loadingCard.addView(ProgressBar(context))
            gap(loadingCard, 10)
            loadingCard.addView(
                HelpdeskTheme.text(context, "Melakukan SNMP walk ke OLT...", 12f, HelpdeskTheme.webMuted)
            )
            dynamicContainer.addView(loadingCard)
            return
        }

        val payload = latestOltPayload
        if (payload == null || !payload.configured) {
            val infoBox = webPanel(16).apply {
                background = HelpdeskTheme.shape(context, HelpdeskTheme.indigoPillBg, 18, Color.TRANSPARENT)
            }
            infoBox.addView(
                HelpdeskTheme.text(
                    context,
                    "Modul OLT SNMP Siap Digunakan",
                    13f,
                    HelpdeskTheme.indigoPillText,
                    true
                )
            )
            gap(infoBox, 6)
            infoBox.addView(
                HelpdeskTheme.text(
                    context,
                    "Mendukung ZTE GPON (C300/C320), Huawei GPON (MA5600/5800), CTC EPON (Hioso/C-Data/HSGQ/BDCOM), VSOL EPON/GPON, dan Custom OID. Tambahkan OLT lewat Web HelpDesk -> Cek Redaman -> OLT SNMP.",
                    11.5f,
                    HelpdeskTheme.text
                )
            )
            dynamicContainer.addView(infoBox)
            return
        }

        if (!payload.matchedHint.isNullOrBlank()) {
            val hintCard = webPanel(12)
            hintCard.addView(HelpdeskTheme.text(context, payload.matchedHint, 11.5f, HelpdeskTheme.webBlueText, true))
            dynamicContainer.addView(hintCard)
            gap(dynamicContainer, 10)
        }

        // OLT System Status Summary Cards (matching Web card layout & mono metadata)
        payload.systemStatuses.forEach { st ->
            val card = webPanel(14)
            val top = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val leftCol = HelpdeskTheme.column(context)
            leftCol.addView(HelpdeskTheme.text(context, st.oltName, 12.5f, HelpdeskTheme.text, true))
            leftCol.addView(HelpdeskTheme.mono(context, st.host, 11f, HelpdeskTheme.webMuted))
            top.addView(leftCol, LinearLayout.LayoutParams(0, -2, 1f))
            top.addView(
                HelpdeskTheme.pillBadge(
                    context,
                    if (st.reachable) "● SNMP Aktif" else "● Timeout",
                    if (st.reachable) HelpdeskTheme.webGreen else HelpdeskTheme.webRed,
                    if (st.reachable) HelpdeskTheme.webGreenBg else HelpdeskTheme.webRedBg,
                    if (st.reachable) HelpdeskTheme.webGreenBorder else HelpdeskTheme.webRedBorder
                )
            )
            card.addView(top)
            gap(card, 6)
            card.addView(HelpdeskTheme.text(context, st.sysDescr ?: st.message, 11f, HelpdeskTheme.webMuted))
            gap(card, 6)
            card.addView(
                HelpdeskTheme.mono(
                    context,
                    "Uptime: ${formatDuration(st.uptimeSeconds)} · ${st.onuCount} ONU · ${st.latencyMs} ms",
                    10.5f,
                    HelpdeskTheme.webMuted
                )
            )
            dynamicContainer.addView(card)
            gap(dynamicContainer, 10)
        }

        val allOnus = payload.onus
        val filteredOnus = when (currentOntFilter) {
            "online" -> allOnus.filter { it.status == "online" }
            "offline" -> allOnus.filter { it.status != "online" }
            else -> allOnus
        }

        if (filteredOnus.isEmpty()) {
            val emptyBox = webPanel(18)
            emptyBox.addView(
                HelpdeskTheme.text(
                    context,
                    if (currentOntFilter != "all" && allOnus.isNotEmpty())
                        "Tidak ada ONU berstatus ${if (currentOntFilter == "online") "Online" else "Offline / LOS"}"
                    else
                        "Belum ada ONU yang cocok",
                    13.5f,
                    bold = true
                )
            )
            gap(emptyBox, 6)
            emptyBox.addView(
                HelpdeskTheme.text(
                    context,
                    if (currentOntFilter != "all" && allOnus.isNotEmpty())
                        "Ubah filter status ONT di atas ke Semua untuk melihat ${allOnus.size} ONU yang terbaca."
                    else if (getCurrentQuery().isNotEmpty())
                        "Tidak ada ONU pada OLT yang cocok dengan \"${getCurrentQuery()}\"."
                    else
                        "Belum ada ONU terbaca dari OLT. Pastikan port UDP 161 & community read-only OLT mengizinkan koneksi server.",
                    11.5f,
                    HelpdeskTheme.webMuted
                )
            )
            dynamicContainer.addView(emptyBox)
            return
        }

        dynamicContainer.addView(
            HelpdeskTheme.text(
                context,
                "DAFTAR ONU / ONT TERBACA VIA SNMP (${filteredOnus.size})",
                11f,
                HelpdeskTheme.webMuted,
                true
            ).apply { letterSpacing = 0.05f }
        )
        gap(dynamicContainer, 8)

        filteredOnus.forEach { onu ->
            val card = webPanel(14)
            val top = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val leftHeader = HelpdeskTheme.column(context)
            leftHeader.addView(HelpdeskTheme.text(context, onu.name ?: "ONU-${onu.onuId}", 14f, HelpdeskTheme.text, true))
            leftHeader.addView(
                HelpdeskTheme.mono(
                    context,
                    "${onu.ponPort} · ONU ${onu.onuId} · ${onu.oltName}",
                    11f,
                    HelpdeskTheme.webMuted
                )
            )
            top.addView(leftHeader, LinearLayout.LayoutParams(0, -2, 1f))

            val (stLabel, stFg, stBg, stBorder) = when (onu.status) {
                "online" -> arrayOf("● Online", HelpdeskTheme.webGreen, HelpdeskTheme.webGreenBg, HelpdeskTheme.webGreenBorder)
                "los" -> arrayOf("● LOS", HelpdeskTheme.webRed, HelpdeskTheme.webRedBg, HelpdeskTheme.webRedBorder)
                "dying_gasp" -> arrayOf("● Dying Gasp", HelpdeskTheme.webAmber, HelpdeskTheme.webAmberBg, HelpdeskTheme.webAmberBorder)
                "offline" -> arrayOf("● Offline", HelpdeskTheme.webMuted, HelpdeskTheme.webTile, HelpdeskTheme.webBorder)
                else -> arrayOf("● Unknown", HelpdeskTheme.webMuted, HelpdeskTheme.webTile, HelpdeskTheme.webBorder)
            }
            top.addView(
                HelpdeskTheme.pillBadge(context, stLabel as String, stFg as Int, stBg as Int, stBorder as Int)
            )
            card.addView(top)
            gap(card, 10)

            val (optFg, optBg, optBorder) = opticalBadgeColors(onu.health)
            val rxBadgeStr = onu.rxPowerDbm?.let { String.format(Locale.US, "%.2f dBm · %s", it, onu.healthLabel) } ?: "RX: —"
            val badgeStrip = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            badgeStrip.addView(HelpdeskTheme.pillBadge(context, rxBadgeStr, optFg, optBg, optBorder, monoFont = true))
            card.addView(badgeStrip)
            gap(card, 8)

            val snOrMac = onu.serialNumber ?: onu.macAddress
            if (!snOrMac.isNullOrBlank()) {
                addKeyValueRow(card, "SN / MAC ONU", snOrMac, copyable = true, mono = true)
            }
            addKeyValueRow(
                card,
                "OLT RX / ONT TX",
                (onu.oltRxPowerDbm?.let { String.format(Locale.US, "%.2f dBm", it) } ?: "—") +
                    " / " +
                    (onu.txPowerDbm?.let { String.format(Locale.US, "%.2f dBm", it) } ?: "—"),
                mono = true
            )
            addKeyValueRow(
                card,
                "Jarak Kabel",
                onu.distanceMeters?.let { "$it m" } ?: "—",
                mono = true
            )
            if (!onu.lastDownCause.isNullOrBlank()) {
                addKeyValueRow(card, "Down Terakhir", onu.lastDownCause)
            }

            dynamicContainer.addView(card)
            gap(dynamicContainer, 10)
        }
    }

    private fun renderStandbyCards(payload: CpeLookupPayload?, totalDevicesBeforeFilter: Int) {
        val query = getCurrentQuery()
        val infoCard = webPanel(18)
        infoCard.addView(
            HelpdeskTheme.text(
                context,
                when {
                    currentOntFilter != "all" && totalDevicesBeforeFilter > 0 ->
                        "Tidak ada ONT berstatus ${if (currentOntFilter == "online") "Online" else "Offline"} ($totalDevicesBeforeFilter total)"
                    query.isNotEmpty() -> "Tidak ditemukan perangkat ONT untuk \"$query\""
                    else -> "Cari Akun PPPoE atau IP WAN Pelanggan"
                },
                14f,
                HelpdeskTheme.text,
                bold = true
            )
        )
        gap(infoCard, 6)
        infoCard.addView(
            HelpdeskTheme.text(
                context,
                when {
                    currentOntFilter != "all" && totalDevicesBeforeFilter > 0 ->
                        "Ketuk Semua pada filter Status ONT untuk melihat seluruh perangkat yang terbaca."
                    payload?.connection?.configured == true ->
                        "Masukkan username PPPoE, alamat IP WAN, atau Serial Number ONT di kolom pencarian untuk menampilkan telemetri secara real-time."
                    else ->
                        "Masukkan username PPPoE atau nomor pelanggan untuk mencari tiket terkait, atau pilih tab OLT SNMP di atas."
                },
                11.5f,
                HelpdeskTheme.webMuted
            )
        )
        dynamicContainer.addView(infoCard)
        gap(dynamicContainer, 12)

        val modules = listOf(
            "1. Redaman Optik Client" to "RX Power & TX Power ONT (dBm), OLT RX, suhu modul PON, dan klasifikasi redaman normal/LOS.",
            "2. WAN & Akun PPPoE" to "Username PPPoE, status koneksi, IPv4 WAN, VLAN ID, MAC WAN, gateway, DNS, dan uptime.",
            "3. WiFi & Nama SSID" to "Status WLAN 2.4 GHz / 5 GHz, nama SSID, channel, keamanan, dan jumlah klien terhubung.",
            "4. Perangkat Terhubung" to "Daftar HP, laptop, dan perangkat LAN pelanggan beserta IP, MAC, dan sinyal RSSI."
        )
        modules.forEach { (title, desc) ->
            val modCard = webPanel(14)
            modCard.addView(HelpdeskTheme.text(context, title, 12.5f, HelpdeskTheme.text, bold = true))
            gap(modCard, 4)
            modCard.addView(HelpdeskTheme.text(context, desc, 11.5f, HelpdeskTheme.webMuted))
            dynamicContainer.addView(modCard)
            gap(dynamicContainer, 8)
        }
    }

    private fun addMetricGrid(parent: LinearLayout, items: List<Triple<String, String, Int>>) {
        items.chunked(2).forEachIndexed { rowIdx, pair ->
            val row = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
            }
            pair.forEachIndexed { colIdx, (label, valText, valColor) ->
                val tile = HelpdeskTheme.column(context, 10).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.webTile, 10, HelpdeskTheme.webBorder)
                }
                tile.addView(HelpdeskTheme.text(context, label, 10.5f, HelpdeskTheme.webMuted))
                gap(tile, 4)
                tile.addView(
                    HelpdeskTheme.mono(context, valText, 13f, valColor, bold = true).apply {
                        maxLines = 1
                        ellipsize = TextUtils.TruncateAt.END
                    }
                )
                row.addView(
                    tile,
                    LinearLayout.LayoutParams(0, -2, 1f).apply {
                        if (colIdx == 0 && pair.size > 1) marginEnd = dp(6)
                    }
                )
            }
            parent.addView(row)
            if (rowIdx < (items.size + 1) / 2 - 1) gap(parent, 8)
        }
    }

    private fun addKeyValueRow(
        parent: LinearLayout,
        key: String,
        value: String,
        copyable: Boolean = false,
        mono: Boolean = false
    ) {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(6), 0, dp(6))
            if (copyable) {
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    val cb = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                    cb?.setPrimaryClip(ClipData.newPlainText(key, value))
                    Toast.makeText(context, "$key disalin", Toast.LENGTH_SHORT).show()
                }
            }
        }
        row.addView(
            HelpdeskTheme.text(context, key, 11.5f, HelpdeskTheme.webMuted),
            LinearLayout.LayoutParams(0, -2, 0.42f)
        )
        val displayValue = if (copyable) "$value  [Salin]" else value
        val valColor = if (copyable) HelpdeskTheme.webBlueText else HelpdeskTheme.text
        val valView = (if (mono) HelpdeskTheme.mono(context, displayValue, 12f, valColor, true)
        else HelpdeskTheme.text(context, displayValue, 12f, valColor, true)).apply {
            gravity = Gravity.END
            setTextIsSelectable(!copyable)
        }
        row.addView(valView, LinearLayout.LayoutParams(0, -2, 0.58f))
        parent.addView(row)
    }

    private fun opticalBadgeColors(health: String): Triple<Int, Int, Int> = when (health) {
        "good" -> Triple(HelpdeskTheme.webGreen, HelpdeskTheme.webGreenBg, HelpdeskTheme.webGreenBorder)
        "warning" -> Triple(HelpdeskTheme.webAmber, HelpdeskTheme.webAmberBg, HelpdeskTheme.webAmberBorder)
        "critical" -> Triple(HelpdeskTheme.webRed, HelpdeskTheme.webRedBg, HelpdeskTheme.webRedBorder)
        else -> Triple(HelpdeskTheme.webMuted, HelpdeskTheme.webTile, HelpdeskTheme.webBorder)
    }

    private fun formatDuration(seconds: Long?): String {
        if (seconds == null || seconds < 0) return "—"
        val d = seconds / 86400
        val h = (seconds % 86400) / 3600
        val m = (seconds % 3600) / 60
        return when {
            d > 0 -> "${d}h ${h}j ${m}m"
            h > 0 -> "${h}j ${m}m"
            else -> "$m menit"
        }
    }
}
