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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import androidx.lifecycle.viewmodel.compose.viewModel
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
    Tab("expenses", "المصاريف", Icons.AutoMirrored.Filled.List),
)

/** Current data, read by every screen (keeps the navigation graph stable). */
val LocalFundState = compositionLocalOf<FundState> { error("FundState not provided") }

/** Route of the add/edit transaction screen. All arguments are optional. */
fun txnRoute(id: Long = 0, type: String = "") = "txn?id=$id&type=$type&member=0&period=0"

@Composable
fun FundApp(vm: FundViewModel = viewModel()) {
    val toaster = remember { Toaster() }
    // While the app is on screen: sync with the sheet now and every 45 seconds.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                // leaving the app: what waits for «تراجع» goes now
                toaster.hide()
                vm.flush()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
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

    CompositionLocalProvider(LocalFundState provides state, LocalToaster provides toaster) {
        Scaffold(
            bottomBar = {
                if (tabs.any { it.route == route }) {
                    NavigationBar {
                        tabs.forEach { t ->
                            NavigationBarItem(
                                selected = route == t.route,
                                onClick = { nav.openTab(t.route) },
                                icon = { Icon(t.icon, contentDescription = null) },
                                label = { Text(t.label) },
                            )
                        }
                    }
                }
            },
        ) { pad ->
          Box(Modifier.padding(pad).fillMaxSize()) {
            NavHost(nav, startDestination = "home", modifier = Modifier.fillMaxSize()) {
                composable("home") { DashboardScreen(LocalFundState.current, vm, nav) }
                composable("members") { MembersScreen(LocalFundState.current, nav) }
                composable("month") { MonthScreen(LocalFundState.current, nav) }
                composable("expenses") { ExpensesScreen(LocalFundState.current, nav) }
                composable("txns") { TransactionsScreen(LocalFundState.current, nav) }
                composable(
                    "pay?member={member}&from={from}",
                    arguments = listOf(
                        navArgument("member") { type = NavType.LongType; defaultValue = 0L },
                        navArgument("from") { type = NavType.IntType; defaultValue = 0 },
                    ),
                ) { entry ->
                    PayScreen(
                        LocalFundState.current, vm, nav,
                        vm.realId(entry.arguments?.getLong("member") ?: 0L),
                        entry.arguments?.getInt("from") ?: 0,
                    )
                }
                composable(
                    "memberEdit?id={id}",
                    arguments = listOf(navArgument("id") { type = NavType.LongType; defaultValue = 0L }),
                ) { entry ->
                    MemberEditScreen(LocalFundState.current, vm, nav, vm.realId(entry.arguments?.getLong("id") ?: 0L))
                }
                composable("settings") { SettingsScreen(LocalFundState.current, vm, nav) }
                composable(
                    "member/{id}",
                    arguments = listOf(navArgument("id") { type = NavType.LongType }),
                ) { entry ->
                    MemberDetailScreen(LocalFundState.current, vm, nav, vm.realId(entry.arguments?.getLong("id") ?: 0L))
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
                        id = vm.realId(a?.getLong("id") ?: 0L),
                        presetType = a?.getString("type").orEmpty(),
                    )
                }
            }
            ToastHost(toaster, Modifier.align(Alignment.BottomCenter))
          }
        }
    }
}
