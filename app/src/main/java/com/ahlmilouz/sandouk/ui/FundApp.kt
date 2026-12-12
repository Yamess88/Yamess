package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab("home", "الرئيسية", Icons.Filled.Home),
    Tab("members", "الأعضاء", Icons.Filled.Person),
    Tab("month", "الاشتراكات", Icons.Filled.DateRange),
    Tab("txns", "العمليات", Icons.AutoMirrored.Filled.List),
)

/** Current data, read by every screen (keeps the navigation graph stable). */
val LocalFundState = compositionLocalOf<FundState> { error("FundState not provided") }

/** Route of the add/edit transaction screen. All arguments are optional. */
fun txnRoute(id: Long = 0, type: String = "", member: Long = 0, period: Int = 0) =
    "txn?id=$id&type=$type&member=$member&period=$period"

@Composable
fun FundApp(vm: FundViewModel = viewModel()) {
    // While the app is on screen: sync with the sheet now and every 45 seconds.
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                vm.sync()
                delay(45_000)
            }
        }
    }
    val stateOrNull by vm.state.collectAsStateWithLifecycle()
    val state = stateOrNull
    if (state == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        return
    }
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route

    CompositionLocalProvider(LocalFundState provides state) {
        Scaffold(
            bottomBar = {
                if (tabs.any { it.route == route }) {
                    NavigationBar {
                        tabs.forEach { t ->
                            NavigationBarItem(
                                selected = route == t.route,
                                onClick = {
                                    nav.navigate(t.route) {
                                        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                                        launchSingleTop = true
                                        restoreState = true
                                    }
                                },
                                icon = { Icon(t.icon, contentDescription = null) },
                                label = { Text(t.label) },
                            )
                        }
                    }
                }
            },
        ) { pad ->
            NavHost(nav, startDestination = "home", modifier = Modifier.padding(pad)) {
                composable("home") { DashboardScreen(LocalFundState.current, vm, nav) }
                composable("members") { MembersScreen(LocalFundState.current, vm, nav) }
                composable("month") { MonthScreen(LocalFundState.current, vm) }
                composable("txns") { TransactionsScreen(LocalFundState.current, nav) }
                composable("settings") { SettingsScreen(LocalFundState.current, vm, nav) }
                composable(
                    "member/{id}",
                    arguments = listOf(navArgument("id") { type = NavType.LongType }),
                ) { entry ->
                    MemberDetailScreen(LocalFundState.current, vm, nav, entry.arguments?.getLong("id") ?: 0L)
                }
                composable(
                    "txn?id={id}&type={type}&member={member}&period={period}",
                    arguments = listOf(
                        navArgument("id") { type = NavType.LongType; defaultValue = 0L },
                        navArgument("type") { type = NavType.StringType; defaultValue = "" },
                        navArgument("member") { type = NavType.LongType; defaultValue = 0L },
                        navArgument("period") { type = NavType.IntType; defaultValue = 0 },
                    ),
                ) { entry ->
                    val a = entry.arguments
                    TxnEditorScreen(
                        state = LocalFundState.current,
                        vm = vm,
                        nav = nav,
                        id = a?.getLong("id") ?: 0L,
                        presetType = a?.getString("type").orEmpty(),
                        presetMember = a?.getLong("member") ?: 0L,
                        presetPeriod = a?.getInt("period") ?: 0,
                    )
                }
            }
        }
    }
}
