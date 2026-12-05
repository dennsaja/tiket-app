package net.infinityteknik.helpdesk.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.*
import net.infinityteknik.helpdesk.data.*
import java.util.Locale

class CpeDiagnosticsView(context: Context) : ScrollView(context) {
    var onSearchRequested: ((query: String, mode: String) -> Unit)? = null
    var onRefreshDeviceRequested: ((deviceId: String) -> Unit)? = null
    var onOpenLinkedTicket: ((ticket: CpeLinkedTicketData) -> Unit)? = null

    private val root: LinearLayout
    private val statusPill: TextView
    private val searchInput: EditText
    private val searchButton: View
    private val resetButton: View
    private val modeChips = linkedMapOf<String, TextView>()
    private val sectionChips = linkedMapOf<String, TextView>()
    private val dynamicContainer: LinearLayout

    private var currentMode = "all"
    private var currentSection = "all"
    private var selectedDeviceId: String? = null
    private var latestPayload: CpeLookupPayload? = null
    private var isLoading = false
    private var refreshingDeviceId: String? = null

    init {
        isFillViewport = true
        clipToPadding = false
        root = HelpdeskTheme.column(context, 20)

        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleCol = HelpdeskTheme.column(context)
        titleCol.addView(HelpdeskTheme.text(context, "Cek redaman", 28f, bold = true))
        titleCol.addView(
            HelpdeskTheme.text(
                context,
                "Diagnostik optik, WAN/PPPoE, SSID, dan perangkat client",
                12f,
                HelpdeskTheme.muted
            )
        )
        headerRow.addView(titleCol, LinearLayout.LayoutParams(0, -2, 1f))

        statusPill = HelpdeskTheme.text(context, "MEMUAT", 9.5f, HelpdeskTheme.muted, true).apply {
            setPadding(dp(10), dp(5), dp(10), dp(5))
            background = HelpdeskTheme.shape(context, HelpdeskTheme.surface, 14)
        }
        headerRow.addView(statusPill, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(8) })
        root.addView(headerRow)
        gap(root, 16)

        // Search Panel
        val searchPanel = panel(16)
        searchPanel.addView(
            HelpdeskTheme.text(
                context,
                "Cari PPPoE Client / IP WAN / SN ONT",
                12f,
                HelpdeskTheme.muted,
                true
            )
        )
        gap(searchPanel, 8)

        searchInput = EditText(context).apply {
            hint = "Contoh: user.pppoe, 103.x.x.x, atau ZTEGC..."
            textSize = 13f
            setTextColor(HelpdeskTheme.text)
            setHintTextColor(HelpdeskTheme.muted)
            background = HelpdeskTheme.shape(context, HelpdeskTheme.canvas, 14)
            setPadding(dp(14), 0, dp(14), 0)
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            contentDescription = "Cari PPPoE client atau IP WAN"
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                    triggerSearch()
                    true
                } else false
            }
        }
        searchPanel.addView(searchInput, LinearLayout.LayoutParams(-1, dp(48)))
        gap(searchPanel, 10)

        // Mode Filter Chips
        val modeRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        listOf(
            "all" to "Semua",
            "pppoe" to "PPPoE Client",
            "wan" to "IP WAN",
            "serial" to "SN ONT"
        ).forEach { (key, title) ->
            val chip = HelpdeskTheme.text(context, title, 11f).apply {
                gravity = Gravity.CENTER
                minHeight = dp(36)
                setPadding(dp(12), 0, dp(12), 0)
                isFocusable = true
                setOnClickListener {
                    currentMode = key
                    renderModeChips()
                }
            }
            modeChips[key] = chip
            modeRow.addView(chip, LinearLayout.LayoutParams(-2, dp(36)).apply { marginEnd = dp(6) })
        }
        searchPanel.addView(
            HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                addView(modeRow)
            }
        )
        gap(searchPanel, 12)

        val btnRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        searchButton = HelpdeskTheme.button(context, "Cek client", true) { triggerSearch() }
        resetButton = HelpdeskTheme.button(context, "Reset", false) {
            searchInput.setText("")
            triggerSearch()
        }
        btnRow.addView(searchButton, LinearLayout.LayoutParams(0, dp(46), 1f))
        btnRow.addView(
            resetButton,
            LinearLayout.LayoutParams(-2, dp(46)).apply { marginStart = dp(8) }
        )
        searchPanel.addView(btnRow)
        root.addView(searchPanel)
        gap(root, 14)

        dynamicContainer = HelpdeskTheme.column(context)
        root.addView(dynamicContainer)

        addView(root)
        renderModeChips()
        renderContent()
    }

    fun setQueryAndSearch(query: String) {
        searchInput.setText(query)
        triggerSearch()
    }

    fun getCurrentQuery(): String = searchInput.text?.toString()?.trim().orEmpty()

    fun getCurrentMode(): String = currentMode

    fun setLoadingState(loading: Boolean) {
        isLoading = loading
        searchButton.isEnabled = !loading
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
        if (payload.devices.isNotEmpty()) {
            if (selectedDeviceId == null || payload.devices.none { it.deviceId == selectedDeviceId }) {
                selectedDeviceId = payload.devices.first().deviceId
            }
        } else {
            selectedDeviceId = null
        }
        renderStatusPill(payload.connection)
        renderContent()
    }

    fun updateSingleDevice(device: CpeDeviceData) {
        val current = latestPayload ?: return
        val updatedList = current.devices.map { if (it.deviceId == device.deviceId) device else it }
        latestPayload = current.copy(devices = updatedList)
        selectedDeviceId = device.deviceId
        refreshingDeviceId = null
        renderContent()
    }

    fun showError(errorMsg: String) {
        isLoading = false
        refreshingDeviceId = null
        searchButton.isEnabled = true
        dynamicContainer.removeAllViews()
        val errPanel = panel(16).apply {
            background = HelpdeskTheme.shape(context, Color.rgb(42, 20, 26), 20, HelpdeskTheme.red)
        }
        errPanel.addView(HelpdeskTheme.text(context, "Belum dapat memuat diagnostik", 14f, HelpdeskTheme.red, true))
        gap(errPanel, 6)
        errPanel.addView(HelpdeskTheme.text(context, errorMsg, 12f, HelpdeskTheme.text))
        dynamicContainer.addView(errPanel)
    }

    private fun triggerSearch() {
        hideKeyboard()
        onSearchRequested?.invoke(getCurrentQuery(), currentMode)
    }

    private fun hideKeyboard() {
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(searchInput.windowToken, 0)
    }

    private fun dp(value: Int) = HelpdeskTheme.dp(context, value)
    private fun gap(parent: LinearLayout, size: Int = 12) {
        parent.addView(View(context), LinearLayout.LayoutParams(1, dp(size)))
    }
    private fun panel(padding: Int = 18) = HelpdeskTheme.column(context, padding).apply {
        background = HelpdeskTheme.shape(context)
    }

    private fun renderModeChips() {
        modeChips.forEach { (key, chip) ->
            val active = key == currentMode
            chip.background = HelpdeskTheme.shape(
                context,
                if (active) HelpdeskTheme.blue else HelpdeskTheme.canvas,
                18,
                if (active) HelpdeskTheme.blue else HelpdeskTheme.border
            )
            chip.setTextColor(if (active) Color.WHITE else HelpdeskTheme.muted)
            chip.isSelected = active
        }
    }

    private fun renderStatusPill(conn: CpeConnectionState) {
        when {
            conn.configured && conn.reachable -> {
                statusPill.text = "GENIEACS AKTIF"
                statusPill.setTextColor(HelpdeskTheme.green)
                statusPill.background = HelpdeskTheme.shape(context, Color.rgb(18, 42, 32), 14, HelpdeskTheme.green)
            }
            conn.configured -> {
                statusPill.text = "GENIEACS OFFLINE"
                statusPill.setTextColor(HelpdeskTheme.red)
                statusPill.background = HelpdeskTheme.shape(context, Color.rgb(45, 22, 27), 14, HelpdeskTheme.red)
            }
            else -> {
                statusPill.text = "SIAP GENIEACS"
                statusPill.setTextColor(HelpdeskTheme.amber)
                statusPill.background = HelpdeskTheme.shape(context, Color.rgb(44, 34, 18), 14, HelpdeskTheme.amber)
            }
        }
    }

    private fun renderContent() {
        resetButton.visibility = if (getCurrentQuery().isNotEmpty()) View.VISIBLE else View.GONE
        dynamicContainer.removeAllViews()

        if (isLoading && latestPayload == null) {
            val loadingCard = panel(22)
            loadingCard.gravity = Gravity.CENTER
            loadingCard.addView(ProgressBar(context))
            gap(loadingCard, 10)
            loadingCard.addView(
                HelpdeskTheme.text(context, "Memeriksa telemetri perangkat client...", 12f, HelpdeskTheme.muted)
            )
            dynamicContainer.addView(loadingCard)
            return
        }

        val payload = latestPayload
        if (payload != null && !payload.connection.configured) {
            val standbyBanner = panel(16).apply {
                background = HelpdeskTheme.shape(context, Color.rgb(26, 31, 52), 20, Color.rgb(58, 79, 138))
            }
            standbyBanner.addView(
                HelpdeskTheme.text(
                    context,
                    "Siap Dihubungkan ke GenieACS (TR-069)",
                    13f,
                    Color.rgb(172, 189, 255),
                    true
                )
            )
            gap(standbyBanner, 6)
            standbyBanner.addView(
                HelpdeskTheme.text(
                    context,
                    "Modul cek redaman optik, WAN/PPPoE, WiFi SSID, dan perangkat terhubung sudah aktif. Hubungkan URL server GenieACS NBI melalui menu Pengaturan Sistem di Web HelpDesk kapan saja.",
                    11.5f,
                    HelpdeskTheme.text
                )
            )
            dynamicContainer.addView(standbyBanner)
            gap(dynamicContainer, 14)
        } else if (payload != null && payload.connection.configured && !payload.connection.reachable) {
            val warnBanner = panel(16).apply {
                background = HelpdeskTheme.shape(context, Color.rgb(44, 22, 26), 20, HelpdeskTheme.red)
            }
            warnBanner.addView(HelpdeskTheme.text(context, "GenieACS Belum Terjangkau", 13f, HelpdeskTheme.red, true))
            gap(warnBanner, 4)
            warnBanner.addView(HelpdeskTheme.text(context, payload.connection.message, 11.5f, HelpdeskTheme.text))
            dynamicContainer.addView(warnBanner)
            gap(dynamicContainer, 14)
        }

        // Matched HelpDesk Tickets
        if (payload != null && payload.matchedTickets.isNotEmpty()) {
            val ticketBox = panel(16)
            ticketBox.addView(
                HelpdeskTheme.text(
                    context,
                    "TIKET HELPDESK TERKAIT (${payload.matchedTickets.size})",
                    11f,
                    Color.rgb(156, 174, 255),
                    true
                )
            )
            gap(ticketBox, 8)
            payload.matchedTickets.take(4).forEachIndexed { idx, t ->
                val item = HelpdeskTheme.column(context, 12).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.canvas, 14)
                    isClickable = true
                    isFocusable = true
                    setOnClickListener { onOpenLinkedTicket?.invoke(t) }
                }
                item.addView(HelpdeskTheme.text(context, "#${t.ticketNumber} · ${t.title}", 13f, bold = true))
                val meta = listOfNotNull(
                    t.reporterName,
                    t.pppoeAccount?.let { "PPPoE: $it" },
                    t.ontSerialNumber?.let { "SN: $it" }
                ).joinToString(" · ")
                if (meta.isNotBlank()) {
                    gap(item, 4)
                    item.addView(HelpdeskTheme.text(context, meta, 11f, HelpdeskTheme.muted))
                }
                ticketBox.addView(item)
                if (idx < minOf(payload.matchedTickets.size, 4) - 1) gap(ticketBox, 8)
            }
            dynamicContainer.addView(ticketBox)
            gap(dynamicContainer, 14)
        }

        val devices = payload?.devices.orEmpty()
        val selected = devices.firstOrNull { it.deviceId == selectedDeviceId } ?: devices.firstOrNull()

        if (selected == null) {
            renderStandbyCards(payload)
            return
        }

        // Device Selector Chips if multiple devices found
        if (devices.size > 1) {
            dynamicContainer.addView(
                HelpdeskTheme.text(
                    context,
                    "Pilih perangkat ONT (${devices.size} ditemukan)",
                    11.5f,
                    HelpdeskTheme.muted,
                    true
                )
            )
            gap(dynamicContainer, 8)
            val devRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
            devices.forEach { dev ->
                val active = dev.deviceId == selected.deviceId
                val labelText = dev.wan.pppoeUsername ?: dev.serialNumber ?: dev.deviceId
                val chip = HelpdeskTheme.text(context, labelText, 11.5f, if (active) Color.WHITE else HelpdeskTheme.text, active).apply {
                    gravity = Gravity.CENTER_VERTICAL
                    minHeight = dp(40)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(dp(14), 0, dp(14), 0)
                    background = HelpdeskTheme.shape(
                        context,
                        if (active) HelpdeskTheme.blue else HelpdeskTheme.surface,
                        18,
                        if (active) HelpdeskTheme.blue else HelpdeskTheme.border
                    )
                    setOnClickListener {
                        selectedDeviceId = dev.deviceId
                        renderContent()
                    }
                }
                devRow.addView(chip, LinearLayout.LayoutParams(-2, dp(40)).apply { marginEnd = dp(8) })
            }
            dynamicContainer.addView(
                HorizontalScrollView(context).apply {
                    isHorizontalScrollBarEnabled = false
                    addView(devRow)
                }
            )
            gap(dynamicContainer, 14)
        }

        // Selected Device Summary + Live Refresh Action
        val hero = panel(18).apply { background = OrbitBackdrop() }
        val topBadgeRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val onlineText = if (selected.online) "ONT ONLINE" else "ONT OFFLINE"
        val onlineColor = if (selected.online) HelpdeskTheme.green else HelpdeskTheme.muted
        topBadgeRow.addView(HelpdeskTheme.text(context, onlineText, 10.5f, onlineColor, true))
        topBadgeRow.addView(
            HelpdeskTheme.text(
                context,
                "  ·  " + selected.optical.healthLabel.uppercase(Locale.ROOT),
                10.5f,
                opticalColor(selected.optical.health),
                true
            )
        )
        hero.addView(topBadgeRow)
        gap(hero, 8)
        hero.addView(
            HelpdeskTheme.text(
                context,
                selected.wan.pppoeUsername ?: selected.serialNumber ?: selected.deviceId,
                21f,
                bold = true
            )
        )
        val hwSubtitle = listOfNotNull(
            selected.manufacturer,
            selected.model,
            selected.serialNumber?.let { "SN: $it" }
        ).joinToString(" · ").ifBlank { selected.deviceId }
        gap(hero, 4)
        hero.addView(HelpdeskTheme.text(context, hwSubtitle, 12f, HelpdeskTheme.muted))
        gap(hero, 14)

        val isRefreshingThis = refreshingDeviceId == selected.deviceId
        val refreshBtn = HelpdeskTheme.button(
            context,
            if (isRefreshingThis) "Menyinkronkan ONT..." else "Refresh live parameter ONT",
            false
        ) {
            if (!isRefreshingThis) onRefreshDeviceRequested?.invoke(selected.deviceId)
        }.apply { isEnabled = !isRefreshingThis }
        hero.addView(refreshBtn, LinearLayout.LayoutParams(-1, dp(46)))
        dynamicContainer.addView(hero)
        gap(dynamicContainer, 14)

        // Section Filter Tabs
        val secRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        sectionChips.clear()
        listOf(
            "all" to "Semua Panel",
            "optical" to "Redaman Optik",
            "wan" to "WAN & PPPoE",
            "ssid" to "SSID (${selected.ssids.size})",
            "devices" to "Perangkat (${selected.connectedDevices.size})"
        ).forEach { (secKey, secTitle) ->
            val active = currentSection == secKey
            val chip = HelpdeskTheme.text(context, secTitle, 11f, if (active) Color.WHITE else HelpdeskTheme.muted, active).apply {
                gravity = Gravity.CENTER
                minHeight = dp(38)
                setPadding(dp(13), 0, dp(13), 0)
                background = HelpdeskTheme.shape(
                    context,
                    if (active) HelpdeskTheme.blue else HelpdeskTheme.surface,
                    18
                )
                setOnClickListener {
                    currentSection = secKey
                    renderContent()
                }
            }
            sectionChips[secKey] = chip
            secRow.addView(chip, LinearLayout.LayoutParams(-2, dp(38)).apply { marginEnd = dp(6) })
        }
        dynamicContainer.addView(
            HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                addView(secRow)
            }
        )
        gap(dynamicContainer, 14)

        if (currentSection == "all" || currentSection == "optical") {
            renderOpticalCard(selected)
            gap(dynamicContainer, 14)
        }
        if (currentSection == "all" || currentSection == "wan") {
            renderWanCard(selected)
            gap(dynamicContainer, 14)
        }
        if (currentSection == "all" || currentSection == "ssid") {
            renderSsidCard(selected)
            gap(dynamicContainer, 14)
        }
        if (currentSection == "all" || currentSection == "devices") {
            renderConnectedDevicesCard(selected)
            gap(dynamicContainer, 14)
        }
    }

    private fun renderOpticalCard(dev: CpeDeviceData) {
        val card = panel(18)
        card.addView(HelpdeskTheme.text(context, "1. REDAMAN OPTIK CLIENT", 11f, Color.rgb(156, 174, 255), true))
        gap(card, 10)

        val rxText = dev.optical.rxPowerDbm?.let { String.format(Locale.US, "%.2f dBm", it) } ?: "Belum terbaca"
        card.addView(HelpdeskTheme.text(context, rxText, 30f, opticalColor(dev.optical.health), true))
        card.addView(
            HelpdeskTheme.text(
                context,
                "${dev.optical.healthLabel} · Standar normal -8.0 s/d -25.0 dBm",
                11.5f,
                HelpdeskTheme.muted
            )
        )
        gap(card, 14)

        addKeyValueRow(card, "TX Power (ONT)", dev.optical.txPowerDbm?.let { String.format(Locale.US, "%.2f dBm", it) } ?: "—")
        addKeyValueRow(card, "OLT RX Power", dev.optical.oltRxPowerDbm?.let { String.format(Locale.US, "%.2f dBm", it) } ?: "—")
        addKeyValueRow(card, "Suhu Transceiver", dev.optical.temperatureC?.let { String.format(Locale.US, "%.1f C", it) } ?: "—")
        addKeyValueRow(card, "Tegangan Optik", dev.optical.voltageV?.let { String.format(Locale.US, "%.2f V", it) } ?: "—")
        addKeyValueRow(card, "Uptime ONT", formatDuration(dev.uptimeSeconds))
        dynamicContainer.addView(card)
    }

    private fun renderWanCard(dev: CpeDeviceData) {
        val card = panel(18)
        card.addView(HelpdeskTheme.text(context, "2. WAN & AKUN PPPOE", 11f, Color.rgb(156, 174, 255), true))
        gap(card, 10)

        addKeyValueRow(card, "Username PPPoE", dev.wan.pppoeUsername ?: "—", copyable = dev.wan.pppoeUsername != null)
        addKeyValueRow(card, "IPv4 WAN", dev.wan.ipv4 ?: "—", copyable = dev.wan.ipv4 != null)
        addKeyValueRow(
            card,
            "Mode & Status",
            listOfNotNull(dev.wan.connectionType, dev.wan.status).joinToString(" · ").ifBlank { "—" }
        )
        addKeyValueRow(
            card,
            "VLAN / MAC WAN",
            listOfNotNull(dev.wan.vlanId?.let { "VLAN $it" }, dev.wan.macAddress).joinToString(" · ").ifBlank { "—" }
        )
        addKeyValueRow(card, "Gateway", dev.wan.gateway ?: "—")
        addKeyValueRow(card, "DNS Server", dev.wan.dnsServers ?: "—")
        addKeyValueRow(card, "Uptime Sesi WAN", formatDuration(dev.wan.uptimeSeconds))

        if (dev.wan.interfaces.size > 1) {
            gap(card, 10)
            card.addView(HelpdeskTheme.text(context, "Daftar Interface WAN (${dev.wan.interfaces.size})", 11.5f, HelpdeskTheme.muted, true))
            gap(card, 6)
            dev.wan.interfaces.forEach { iface ->
                val sub = HelpdeskTheme.column(context, 10).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.canvas, 12)
                }
                sub.addView(HelpdeskTheme.text(context, "${iface.name} · ${iface.connectionType} · ${iface.status}", 12f, bold = true))
                val detail = listOfNotNull(
                    iface.pppoeUsername?.let { "User: $it" },
                    iface.ipv4?.let { "IP: $it" },
                    iface.vlanId?.let { "VLAN $it" }
                ).joinToString(" · ").ifBlank { "Tanpa IP publik" }
                sub.addView(HelpdeskTheme.text(context, detail, 11f, HelpdeskTheme.muted))
                card.addView(sub, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
            }
        }
        dynamicContainer.addView(card)
    }

    private fun renderSsidCard(dev: CpeDeviceData) {
        val card = panel(18)
        card.addView(HelpdeskTheme.text(context, "3. WIFI & NAMA SSID", 11f, Color.rgb(156, 174, 255), true))
        gap(card, 10)

        if (dev.ssids.isEmpty()) {
            card.addView(
                HelpdeskTheme.text(
                    context,
                    "Data SSID belum terbaca dari perangkat. Ketuk Refresh live parameter ONT untuk menarik data WiFi.",
                    12f,
                    HelpdeskTheme.muted
                )
            )
        } else {
            dev.ssids.forEachIndexed { idx, wlan ->
                val box = HelpdeskTheme.column(context, 12).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.canvas, 14)
                }
                val top = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                top.addView(
                    HelpdeskTheme.text(context, wlan.ssid, 14f, bold = true),
                    LinearLayout.LayoutParams(0, -2, 1f)
                )
                val stateLabel = "${wlan.band} · " + if (wlan.enabled) "AKTIF" else "NONAKTIF"
                top.addView(
                    HelpdeskTheme.text(
                        context,
                        stateLabel,
                        10.5f,
                        if (wlan.enabled) HelpdeskTheme.green else HelpdeskTheme.muted,
                        true
                    )
                )
                box.addView(top)
                gap(box, 6)
                val meta = listOfNotNull(
                    "${wlan.associatedCount} klien terhubung",
                    wlan.channel?.let { "Ch $it" },
                    wlan.securityMode,
                    wlan.bssid
                ).joinToString(" · ")
                box.addView(HelpdeskTheme.text(context, meta, 11.5f, HelpdeskTheme.muted))
                card.addView(box)
                if (idx < dev.ssids.size - 1) gap(card, 8)
            }
        }
        dynamicContainer.addView(card)
    }

    private fun renderConnectedDevicesCard(dev: CpeDeviceData) {
        val card = panel(18)
        val activeCount = dev.connectedDevices.count { it.active }
        card.addView(
            HelpdeskTheme.text(
                context,
                "4. PERANGKAT TERHUBUNG ($activeCount AKTIF / ${dev.connectedDevices.size} TOTAL)",
                11f,
                Color.rgb(156, 174, 255),
                true
            )
        )
        gap(card, 10)

        if (dev.connectedDevices.isEmpty()) {
            card.addView(
                HelpdeskTheme.text(
                    context,
                    "Belum ada perangkat WiFi/LAN yang tercatat pada tabel host ONT.",
                    12f,
                    HelpdeskTheme.muted
                )
            )
        } else {
            dev.connectedDevices.forEachIndexed { idx, host ->
                val box = HelpdeskTheme.column(context, 12).apply {
                    background = HelpdeskTheme.shape(context, HelpdeskTheme.canvas, 14)
                }
                val top = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                top.addView(
                    HelpdeskTheme.text(context, host.hostName, 13.5f, bold = true),
                    LinearLayout.LayoutParams(0, -2, 1f)
                )
                top.addView(
                    HelpdeskTheme.text(
                        context,
                        host.interfaceType,
                        10.5f,
                        if (host.active) HelpdeskTheme.green else HelpdeskTheme.muted,
                        true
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
                box.addView(HelpdeskTheme.text(context, details, 11f, HelpdeskTheme.muted))
                card.addView(box)
                if (idx < dev.connectedDevices.size - 1) gap(card, 8)
            }
        }
        dynamicContainer.addView(card)
    }

    private fun renderStandbyCards(payload: CpeLookupPayload?) {
        val query = getCurrentQuery()
        val infoCard = panel(18)
        infoCard.addView(
            HelpdeskTheme.text(
                context,
                if (query.isNotEmpty()) "Perangkat tidak ditemukan untuk \"$query\"" else "Siap memeriksa parameter perangkat client",
                15f,
                bold = true
            )
        )
        gap(infoCard, 6)
        infoCard.addView(
            HelpdeskTheme.text(
                context,
                if (payload?.connection?.configured == true)
                    "Masukkan username PPPoE, alamat IP WAN, atau Serial Number ONT di atas untuk membaca redaman dan daftar perangkat client."
                else
                    "Masukkan username PPPoE atau nomor pelanggan untuk mencari tiket terkait. Saat GenieACS telah dihubungkan oleh NOC, keempat modul diagnostik di bawah akan menampilkan data ONT secara langsung.",
                12f,
                HelpdeskTheme.muted
            )
        )
        dynamicContainer.addView(infoCard)
        gap(dynamicContainer, 12)

        val modules = listOf(
            "1. Redaman Optik Client" to "Menampilkan RX Power & TX Power ONT (dBm), OLT RX, suhu modul optik, dan status batas normal/LOS.",
            "2. WAN & Akun PPPoE" to "Menampilkan username PPPoE, status sesi koneksi, alamat IP WAN, VLAN ID, MAC WAN, gateway, dan uptime.",
            "3. WiFi & Nama SSID" to "Menampilkan status radio WLAN 2.4 GHz / 5 GHz, nama SSID, channel, mode keamanan, dan jumlah klien WiFi.",
            "4. Perangkat Terhubung" to "Menampilkan daftar HP, laptop, dan perangkat LAN pelanggan beserta alamat IP, MAC, dan kekuatan sinyal RSSI."
        )
        modules.forEach { (title, desc) ->
            val modCard = panel(15)
            modCard.addView(HelpdeskTheme.text(context, title, 13f, bold = true))
            gap(modCard, 4)
            modCard.addView(HelpdeskTheme.text(context, desc, 11.5f, HelpdeskTheme.muted))
            dynamicContainer.addView(modCard)
            gap(dynamicContainer, 10)
        }
    }

    private fun addKeyValueRow(parent: LinearLayout, key: String, value: String, copyable: Boolean = false) {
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
            HelpdeskTheme.text(context, key, 12f, HelpdeskTheme.muted),
            LinearLayout.LayoutParams(0, -2, 0.44f)
        )
        val valView = HelpdeskTheme.text(
            context,
            if (copyable) "$value  [Salin]" else value,
            12.5f,
            if (copyable) Color.rgb(156, 174, 255) else HelpdeskTheme.text,
            bold = true
        ).apply {
            gravity = Gravity.END
            setTextIsSelectable(!copyable)
        }
        row.addView(valView, LinearLayout.LayoutParams(0, -2, 0.56f))
        parent.addView(row)
    }

    private fun opticalColor(health: String): Int = when (health) {
        "good" -> HelpdeskTheme.green
        "warning" -> HelpdeskTheme.amber
        "critical" -> HelpdeskTheme.red
        else -> HelpdeskTheme.text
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
