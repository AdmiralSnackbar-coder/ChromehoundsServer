-- =============================================================================
-- Chrome Hounds — Playable AI Hounds Mission Script (Phase 1 prototype)
-- =============================================================================
-- Confirmed usage patterns from game's own mission scripts (event_018.lua):
--   CH_Event_ComEnableAI( "hound2_1" , true );       -- enable AI
--   CH_Event_ComEnableAI( "hound2_1" , false );      -- disable AI
--   CH_Event_ComFollowHound( "hound2_1" , "player" ); -- follow player
--   CH_Event_ComAttackHound( "hound2_1" , "player" ); -- attack player
--
-- Entity naming: "houndG_I" where G=group/team, I=index within group
--   "player" = the human player's hound
--   "hound0_0".."hound0_5" = player's team (group 0)
--   "hound1_0".."hound1_5" = enemy team (group 1)
--
-- AI commands take STRING NAMES directly (no ActorFind needed).
-- =============================================================================

-- Configuration
local AI_ENABLED = true
local FOLLOW_DISTANCE = 50.0
local ATTACK_RANGE = 300.0
local UPDATE_INTERVAL = 0.5

-- State
local aiHounds = {}
local lastUpdate = 0

-- Initialize: enable AI on enemy hounds, make them follow/attack player
function InitAI()
    -- Enemy team (group 1): enable AI on all 6 hounds
    for idx = 0, 5 do
        local name = string.format("hound1_%d", idx)
        CH_Event_ComEnableAI(name, true)
        CH_Event_ComEnableVoiceMacro(name, 1)
        CH_Event_ComEnableReplyOrder(name, 1)
        table.insert(aiHounds, { name = name, state = "idle" })
        print("AI: enabled on " .. name)
    end

    -- Friendly team (group 0): enable AI on hounds 1-5 (not player at index 0)
    for idx = 1, 5 do
        local name = string.format("hound0_%d", idx)
        CH_Event_ComEnableAI(name, true)
        CH_Event_ComEnableVoiceMacro(name, 1)
        CH_Event_ComEnableReplyOrder(name, 1)
        table.insert(aiHounds, { name = name, state = "idle" })
        print("AI: enabled on " .. name)
    end

    print("AI: initialized " .. #aiHounds .. " AI hounds")
end

-- Main AI update
function UpdateAI()
    if not AI_ENABLED then return end

    -- Enemy hounds: attack player or nearest friendly
    for idx = 0, 5 do
        local name = string.format("hound1_%d", idx)
        -- Check if hound is alive (get HP)
        local hp = CH_Event_ActorGetHp(name)
        if hp and hp > 0 then
            -- Attack player
            CH_Event_ComAttackHound(name, "player")
        end
    end

    -- Friendly hounds: follow player
    for idx = 1, 5 do
        local name = string.format("hound0_%d", idx)
        local hp = CH_Event_ActorGetHp(name)
        if hp and hp > 0 then
            CH_Event_ComFollowHound(name, "player")
        end
    end
end

-- Timer callback (re-registers itself)
function AIUpdateTimer()
    UpdateAI()
    CH_Event_RegistTimer("AIUpdateTimer", 0.5, 0)
end

-- Mission start entry point
function ON_MISSION_START()
    print("AI: Mission started")
    InitAI()
    CH_Event_RegistTimer("AIUpdateTimer", 1.0, 0)
    print("AI: Update loop started")
end

-- Register entry point
CH_Event_RegistTimer("ON_MISSION_START", 1.0, 0)