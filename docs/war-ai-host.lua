-- =============================================================================
-- Chrome Hounds — 6v6 War AI Host Script
-- =============================================================================
-- Append this to Event\lua\RegidentFunc.lua on the HOST's Xenia install.
-- Registers a timer that fires after the war match starts and enables AI on
-- all 11 bot hounds. Friendly bots follow the player; enemy bots attack.
--
-- Entity names (from the game's own scripts, e.g. event_018.lua):
--   "hound1_0".."hound1_5" = friendly team
--   "hound2_0".."hound2_5" = enemy team
--   "hound0_0".."hound0_5" = alternate friendly numbering (also tried)
--   "player"                 = the human player's hound
--
-- The server fills the session with 11 bots (5 friendly + 6 enemy).
-- This script makes those 11 hounds AI-controlled.
-- =============================================================================

local WAR_AI_READY = false
local warAITickCount = 0
local warAIRetry = 0

-- Enable AI on a single hound. Returns true if the entity exists.
local function EnableBot(name, behavior)
    if not CH_Event_ActorFind(name) then return false end
    CH_Event_ComEnableAI(name, true)
    CH_Event_ComEnableVoiceMacro(name, 1)
    CH_Event_ComEnableReplyOrder(name, 1)
    if behavior == "follow" then
        CH_Event_ComFollowHound(name, "player")
    else
        CH_Event_ComAttackHound(name, "player")
    end
    return true
end

-- Try to set up AI; retry until hounds exist (match starts later than script load)
function WarAISetup()
    local friendly = 0
    local enemy = 0

    -- Friendly team
    local i = 0
    while i <= 5 do
        if EnableBot("hound1_" .. i, "follow") then friendly = friendly + 1 end
        if EnableBot("hound0_" .. i, "follow") then friendly = friendly + 1 end
        i = i + 1
    end

    -- Enemy team
    i = 0
    while i <= 5 do
        if EnableBot("hound2_" .. i, "attack") then enemy = enemy + 1 end
        i = i + 1
    end

    if friendly + enemy > 0 then
        WAR_AI_READY = true
        CH_Event_MsgShow("WAR AI: " .. friendly .. " friendly, " .. enemy .. " enemy")
        CH_Event_RegistTimer("WarAITick", 3.0, 0)
    else
        -- Hounds not spawned yet; keep retrying (up to ~2 min)
        warAIRetry = warAIRetry + 1
        if warAIRetry < 24 then
            CH_Event_RegistTimer("WarAISetup", 5.0, 0)
        else
            CH_Event_MsgShow("WAR AI: no hounds found")
        end
    end
end

-- Periodically re-assert attack orders (some events reset AI behavior)
function WarAITick()
    if not WAR_AI_READY then return end
    warAITickCount = warAITickCount + 1

    if warAITickCount == 2 or warAITickCount == 6 then
        local i = 0
        while i <= 5 do
            if CH_Event_ActorFind("hound2_" .. i) then
                CH_Event_ComAttackHound("hound2_" .. i, "player")
            end
            i = i + 1
        end
    end
    if warAITickCount < 20 then
        CH_Event_RegistTimer("WarAITick", 3.0, 0)
    end
end

-- Entry point (resident functions load at title boot)
function WarAIInit()
    CH_Event_RegistTimer("WarAISetup", 3.0, 0)
end

CH_Event_RegistTimer("WarAIInit", 2.0, 0)