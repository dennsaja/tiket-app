package net.infinityteknik.helpdesk

import kotlinx.coroutines.runBlocking
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.TextView
import net.infinityteknik.helpdesk.data.*
import net.infinityteknik.helpdesk.ui.TicketDetailActivity
import net.infinityteknik.helpdesk.util.OfflineSyncManager
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[30])
class WorkspaceApiTest {
    @Test fun chatLinkRestoresFinishedTicketAndReportWhileOffline() {
        val context=RuntimeEnvironment.getApplication() as Context
        val session=SessionManager(context)
        session.logout()
        session.saveUser(UserProfile("offline-link", "Teknisi", "tech@example.test", "agent", null, null), "local-token")
        val cached=ApiClient.parseTicketObject(JSONObject("""{"id":"finished","ticketNumber":802,"title":"Pemasangan selesai","status":"resolved","priority":"high","reporterName":"Pelanggan","description":"Pemeriksaan jaringan","latestReport":{"id":"report","summary":"Layanan normal","actionTaken":"Konektor diganti","createdAt":"2026-10-22T01:00:00.000Z"}}"""))
        OfflineSyncManager.saveCachedTickets(context,listOf(cached))
        val controller=Robolectric.buildActivity(TicketDetailActivity::class.java,Intent(context,TicketDetailActivity::class.java).putExtra("ticket_id","finished")).create()
        try {
            val activity=controller.get()
            assertEquals("#802",activity.findViewById<TextView>(R.id.tvDetailTicketNumber).text.toString())
            assertEquals("MENUNGGU VERIFIKASI",activity.findViewById<TextView>(R.id.tvDetailStatusBadge).text.toString())
            assertEquals(View.GONE,activity.findViewById<View>(R.id.reportSection).visibility)
            assertEquals(View.VISIBLE,activity.findViewById<View>(R.id.completedReport).visibility)
            assertTrue(activity.findViewById<TextView>(R.id.submittedReportSummary).text.contains("Konektor diganti"))
        } finally { controller.destroy(); session.logout() }
    }
    @Test fun roomInboxLoadsAllPagesInsteadOfOnlyTheFirstFiftyTickets() = runBlocking {
        val server=MockWebServer(); server.start()
        try {
            val page=JSONArray()
            for(i in 1..100) page.put(JSONObject().put("ticketId","t"+i).put("ticketNumber",i).put("title","Tiket "+i).put("status","assigned"))
            server.enqueue(MockResponse().setBody(page.toString()))
            server.enqueue(MockResponse().setBody("""[{"ticketId":"t101","ticketNumber":101,"title":"Tiket 101","status":"assigned","lastMessage":{"id":"m101","authorId":"other","content":"Siap","authorName":"Tim"}}]"""))
            val rooms=ApiClient.getChatRooms(server.url("/").toString().trimEnd('/'),"token").getOrThrow()
            assertEquals(101,rooms.size); assertEquals("m101",rooms.last().lastMessageId)
            assertEquals("Bearer token",server.takeRequest().getHeader("Authorization"))
            assertTrue(server.takeRequest().path.orEmpty().contains("page=2"))
        } finally { server.shutdown() }
    }
    @Test fun teamConversationUsesTheMembershipProtectedEndpoint() = runBlocking {
        val server=MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setBody("""{"ticket":{"id":"t","ticketNumber":8,"title":"Gangguan","status":"in_progress"},"messages":[{"id":"m","authorId":"noc","content":"Sudah dicek","createdAt":"2026-10-22T01:00:00.000Z","author":{"name":"NOC","role":"noc","avatarUrl":"/api/avatars/noc.jpg"}}]}"""))
            val thread=ApiClient.getTeamThread(server.url("/").toString().trimEnd('/'),"token","t").getOrThrow()
            assertEquals("internal_note",thread.messages.first().type)
            assertEquals("/api/avatars/noc.jpg",thread.messages.first().authorAvatarUrl)
            assertEquals("/api/chat/rooms/t",server.takeRequest().path)
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"error":"Forbidden"}"""))
            val failed=ApiClient.sendTeamMessage(server.url("/").toString().trimEnd('/'),"token","t"," hello ")
            assertEquals(403,(failed.exceptionOrNull() as ApiException).statusCode)
            assertEquals("hello",JSONObject(server.takeRequest().body.readUtf8()).getString("content"))
        } finally { server.shutdown() }
    }
    @Test fun profileUpdatesReturnTheRefreshedIdentityAndPreservePasswordWhitespace() = runBlocking {
        val server=MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setBody("""{"success":true,"token":"new-token","user":{"id":"a","name":"Nama baru","email":"a@example.test","role":"agent","phone":"0812","avatarUrl":null}}"""))
            val result=ApiClient.updateProfile(server.url("/").toString().trimEnd('/'),"old-token",JSONObject().put("name","Nama baru").put("email","a@example.test").put("currentPassword","  secret  ")).getOrThrow()
            assertEquals("new-token",result.second); assertEquals("0812",result.first.phone)
            val request=server.takeRequest()
            assertEquals("PATCH",request.method); assertEquals("/api/mobile/profile",request.path)
            assertEquals("  secret  ",JSONObject(request.body.readUtf8()).getString("currentPassword"))
        } finally { server.shutdown() }
    }

    @Test fun cpeDiagnosticsParsesOpticalWanSsidAndConnectedDevices() = runBlocking {
        val server = MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setBody("""
                {
                  "query": "budi.pppoe",
                  "mode": "pppoe",
                  "connection": { "configured": true, "reachable": true, "source": "genieacs", "endpointMasked": "http://10.10.10.5:7557", "message": "Terhubung" },
                  "devices": [{
                    "deviceId": "dev-1",
                    "serialNumber": "ZTEGC1234567",
                    "manufacturer": "ZTE",
                    "model": "F670L",
                    "online": true,
                    "uptimeSeconds": 7200,
                    "optical": { "rxPowerDbm": -19.25, "txPowerDbm": 2.1, "health": "good", "healthLabel": "Normal / Optimal" },
                    "wan": {
                      "pppoeUsername": "budi.pppoe@isp",
                      "connectionType": "PPPoE",
                      "status": "Connected",
                      "ipv4": "103.55.10.22",
                      "vlanId": 100,
                      "interfaces": [{ "name": "INTERNET", "connectionType": "PPPoE", "status": "Connected", "pppoeUsername": "budi.pppoe@isp", "ipv4": "103.55.10.22", "vlanId": 100 }]
                    },
                    "ssids": [{ "index": 1, "band": "2.4GHz", "ssid": "Budi_WiFi", "enabled": true, "channel": "6", "associatedCount": 2 }],
                    "connectedDevices": [{ "hostName": "iPhone-Budi", "ipAddress": "192.168.1.5", "macAddress": "AA:BB:CC:11:22:33", "interfaceType": "WiFi 2.4GHz", "rssiDbm": -52, "active": true }]
                  }],
                  "matchedTickets": []
                }
            """.trimIndent()))

            val baseUrl = server.url("/").toString().trimEnd('/')
            val payload = ApiClient.lookupCpeDevices(baseUrl, "tech-token", "budi.pppoe", "pppoe").getOrThrow()
            val req = server.takeRequest()
            assertEquals("/api/diagnostics/cpe?q=budi.pppoe&mode=pppoe", req.path)
            assertEquals("Bearer tech-token", req.getHeader("Authorization"))
            assertTrue(payload.connection.configured)
            assertEquals(1, payload.devices.size)
            val dev = payload.devices.first()
            assertEquals(-19.25, dev.optical.rxPowerDbm!!, 0.01)
            assertEquals("budi.pppoe@isp", dev.wan.pppoeUsername)
            assertEquals("Budi_WiFi", dev.ssids.first().ssid)
            assertEquals("iPhone-Budi", dev.connectedDevices.first().hostName)
        } finally { server.shutdown() }
    }

    @Test fun oltSnmpLookupParsesOnuStatusOpticalPowerAndDistance() = runBlocking {
        val server = MockWebServer(); server.start()
        try {
            server.enqueue(MockResponse().setBody("""
                {
                  "query": "ZTEGC",
                  "configured": true,
                  "matchedHint": "Dicocokkan dengan SN ONT tiket: ZTEGC1234567",
                  "systemStatuses": [{
                    "oltId": "olt-1",
                    "oltName": "OLT Pusat C320",
                    "host": "10.10.10.2",
                    "reachable": true,
                    "latencyMs": 32,
                    "sysName": "OLT-PUSAT",
                    "sysDescr": "ZTE ZXA10 C320",
                    "uptimeSeconds": 86400,
                    "detectedVendor": "zte_gpon",
                    "onuCount": 1,
                    "message": "Terhubung"
                  }],
                  "onus": [{
                    "index": "268501248.1",
                    "oltId": "olt-1",
                    "oltName": "OLT Pusat C320",
                    "ponPort": "gpon-olt_1/1/1/1",
                    "onuId": "1",
                    "name": "Budi_Rumah",
                    "serialNumber": "ZTEGC1234567",
                    "macAddress": null,
                    "status": "los",
                    "statusRaw": "LOS (2)",
                    "rxPowerDbm": -31.2,
                    "txPowerDbm": null,
                    "oltRxPowerDbm": -32.0,
                    "distanceMeters": 1450,
                    "lastDownCause": "LOS",
                    "health": "critical",
                    "healthLabel": "Kritis / Potensi LOS"
                  }]
                }
            """.trimIndent()))

            val baseUrl = server.url("/").toString().trimEnd('/')
            val payload = ApiClient.lookupOltOnus(baseUrl, "tech-token", "ZTEGC", forceRefresh = true).getOrThrow()
            val req = server.takeRequest()
            assertEquals("/api/diagnostics/olt?q=ZTEGC&refresh=1", req.path)
            assertTrue(payload.configured)
            assertEquals(1, payload.systemStatuses.size)
            assertEquals("OLT Pusat C320", payload.systemStatuses.first().oltName)
            assertEquals(1, payload.onus.size)
            val onu = payload.onus.first()
            assertEquals("los", onu.status)
            assertEquals(-31.2, onu.rxPowerDbm!!, 0.01)
            assertEquals(1450, onu.distanceMeters)
        } finally { server.shutdown() }
    }
}
