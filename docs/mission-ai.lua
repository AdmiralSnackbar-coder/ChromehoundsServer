-- =============================================================================
-- Chrome Hounds — Mission AI Script (all hound/NPC types)
-- =============================================================================
-- Append to Event\lua\RegidentFunc.lua on the host. A timer enables AI on
-- every hound/NPC found and sets behaviors. Works in any mission.
--
-- Friendly (follow player): hound1_X, hound0_X, c_group_1_X
-- Enemy (attack player):    hound2_X, c_group_2_X
-- =============================================================================

local MISSION_AI_READY = false
local missionAIRetry = 0
local missionAITick = 0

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

function MissionAISetup()
    local friendly = 0
    local enemy = 0
    local i = 0

    -- Friendly hounds: hound1_0..5 and hound0_0..5
    while i <= 6 do
        if EnableBot("hound1_" .. i, "follow") then friendly = friendly + 1 end
        if EnableBot("hound0_" .. i, "follow") then friendly = friendly + 1 end
        i = i + 1
    end

    -- Enemy hounds: hound2_0..6
    i = 0
    while i <= 6 do
        if EnableBot("hound2_" .. i, "attack") then enemy = enemy + 1 end
        i = i + 1
    end

    -- NPC hounds (c_group_X_Y) — the game's story-mission AI units
    i = 0
    while i <= 9 do
        if EnableBot("c_group_1_" .. i, "follow") then friendly = friendly + 1 end
        if EnableBot("c_group_2_" .. i, "attack") then enemy = enemy + 1 end
        i = i + 1
    end

    if friendly + enemy > 0 then
        MISSION_AI_READY = true
        CH_Event_MsgShow("MISSION AI: " .. friendly .. " friendly, " .. enemy .. " enemy")
        CH_Event_RegistTimer("MissionAITick", 5.0, 0)
    else
        missionAIRetry = missionAIRetry + 1
        if missionAIRetry < 30 then
            CH_Event_RegistTimer("MissionAISetup", 4.0, 0)
        else
            CH_Event_MsgShow("MISSION AI: no hounds in this mission")
        end
    end
end

function MissionAITick()
    if not MISSION_AI_READY then return end
    missionAITick = missionAITick + 1
    -- Re-assert attack orders periodically
    if missionAITick == 2 then
        local i = 0
        while i <= 9 do
            if CH_Event_ActorFind("c_group_2_" .. i) then
                CH_Event_ComAttackHound("c_group_2_" .. i, "player")
            end
            i = i + 1
        end
    end
    if missionAITick < 12 then
        CH_Event_RegistTimer("MissionAITick", 5.0, 0)
    end
end

function MissionAIInit()
    CH_Event_RegistTimer("MissionAISetup", 4.0, 0)
end

CH_Event_RegistTimer("MissionAIInit", 2.0, 0)